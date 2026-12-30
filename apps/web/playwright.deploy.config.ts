import { defineConfig } from '@playwright/test';
// First: it marks the run as one against a deployment before the base config is evaluated.
import './e2e/deploy-mode';
import base from './playwright.config';
import './e2e/localhost-dns';

/**
 * The same end-to-end tests against a running deployment instead of local servers, e.g. the
 * production stack on this computer (deploy/README.md: deploy/compose.test.yml):
 *
 *   WEB_ORIGIN=https://localhost:8443 API_URL=https://localhost:8443 ... \
 *     pnpm exec playwright test --config playwright.deploy.config.ts
 *
 * Nothing is started here. The tests that reset rate limits or grant roles need the
 * deployment's Redis and database (REDIS_URL, DATABASE_URL), so this is for test stacks only.
 */
export default defineConfig({
  ...base,
  webServer: undefined,
  use: {
    ...base.use,
    baseURL: process.env.WEB_ORIGIN,
    // The local stack's certificates come from Caddy's own authority.
    ignoreHTTPSErrors: true,
  },
});
