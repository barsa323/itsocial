import path from 'node:path';
import { loadRootEnvFile } from '@itp/config';
import { defineConfig, devices } from '@playwright/test';

loadRootEnvFile();

/**
 * Local runs use their own PostgreSQL database and Redis database, emptied by the API's
 * e2e:prepare script before the servers start, so tests never write into development data.
 * Worker processes load this file again: E2E_BASE_DATABASE_URL keeps the derivation idempotent.
 * Not for playwright.deploy.config.ts, which tests a deployment's own stores.
 */
function useSeparateStores(): void {
  process.env.E2E_BASE_DATABASE_URL ??= process.env.DATABASE_URL;
  const database = new URL(process.env.E2E_BASE_DATABASE_URL!);
  database.pathname = `${database.pathname}_e2e`;
  process.env.DATABASE_URL = database.toString();
  const redis = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  redis.pathname = '/14';
  process.env.REDIS_URL = redis.toString();
}
if (!process.env.E2E_BEHIND_PROXY) useSeparateStores();

const root = path.resolve(__dirname, '../..');
const webUrl = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

/** Tests never talk to the real Google: a stand-in signs its answers (e2e/google.spec.ts). */
const fakeGooglePort = 4010;
const google = {
  GOOGLE_CLIENT_ID: 'e2e-client',
  GOOGLE_CLIENT_SECRET: 'e2e-secret',
  GOOGLE_TEST_SERVER_URL: `http://localhost:${fakeGooglePort}`,
};

const ALONE = /forwarding\.spec\.ts$/;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: webUrl,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', testIgnore: ALONE, use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', testIgnore: ALONE, use: { ...devices['Pixel 7'] } },
    // After all others: it counts requests, and every other test clears those counters.
    { name: 'alone', testMatch: ALONE, dependencies: ['desktop', 'mobile'] },
  ],
  // The servers run from their production builds (pnpm build first).
  webServer: [
    {
      command: 'node test/support/fake-google.ts',
      cwd: path.join(root, 'apps/api'),
      env: { ...google, PORT: String(fakeGooglePort) },
      port: fakeGooglePort,
      reuseExistingServer: false,
    },
    {
      // Fresh e2e database and Redis first; the servers below start one after another.
      command: 'pnpm --filter @itp/api e2e:prepare && pnpm --filter @itp/api start',
      cwd: root,
      // As behind Caddy in production: the address in X-Forwarded-For counts (e2e/forwarding).
      env: { TRUST_PROXY_HOPS: '1', ...google },
      // The health endpoint may answer 503 while dependencies are down, so wait for the port only.
      port: Number(process.env.API_PORT ?? 4000),
      // Never the servers of pnpm dev: they write into the development database.
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // Sends the verification emails the account tests read back from Mailpit.
      command: 'pnpm --filter @itp/worker start',
      cwd: root,
      wait: { stdout: /listening on queue "email"/ },
      timeout: 60_000,
    },
    {
      command: 'pnpm --filter @itp/web start',
      cwd: root,
      env: google,
      url: webUrl,
      // Never the servers of pnpm dev: they write into the development database.
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
