import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { loadRootEnvFile } from '@itp/config';
import { expect, type Page } from '@playwright/test';
import { Redis } from 'ioredis';
import { totpCode, totpStep } from '../../api/src/auth/totp';

loadRootEnvFile();
const root = path.resolve(__dirname, '../../..');
const mailpitUrl = (process.env.MAILPIT_URL ?? 'http://localhost:8025').replace(/\/$/, '');

/** Every run signs up from 127.0.0.1; clear the per-address limits so reruns are not refused. */
export async function resetRateLimits(): Promise<void> {
  const redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1 });
  try {
    const keys = await redis.keys('rl:*');
    if (keys.length > 0) await redis.del(...keys);
  } finally {
    redis.disconnect();
  }
}

/**
 * Waits for the worker to deliver a message to `to` and returns its plain text. With `match`,
 * waits for the newest message whose text matches it.
 */
export async function readEmail(to: string, match?: RegExp): Promise<string> {
  let text = '';
  await expect
    .poll(
      async () => {
        const search = await fetch(
          `${mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
        );
        const found = (await search.json()) as { messages: { ID: string }[] };
        for (const { ID } of found.messages) {
          const message = (await (await fetch(`${mailpitUrl}/api/v1/message/${ID}`)).json()) as {
            Text: string;
          };
          if (!match || match.test(message.Text)) {
            text = message.Text;
            return true;
          }
        }
        return false;
      },
      { timeout: 30_000, message: `email to ${to}` },
    )
    .toBe(true);
  return text;
}

export function newUser(prefix: string) {
  const tag = `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  return {
    email: `${tag}@example.com`,
    username: tag.slice(0, 30),
    password: 'correct horse battery',
  };
}

/** The account menu sits in the left column on desktop and in the top bar on phones. */
export function visible(page: Page, locator: ReturnType<Page['getByRole']>) {
  return locator.locator('visible=true').first();
}

/**
 * A verified member signed in on `page`, made through the real API and the emailed link.
 * page.request shares the page's cookies, so the session cookies land in the browser.
 */
export async function signUpVerified(page: Page, prefix: string) {
  const user = newUser(prefix);
  const register = await page.request.post('/api/v1/auth/register', { data: user });
  expect(register.status()).toBe(202);
  const token = /verify-email\?token=([\w-]+)/.exec(await readEmail(user.email))?.[1];
  expect(token, 'verification token').toBeTruthy();
  expect((await page.request.post('/api/v1/auth/verify-email', { data: { token } })).status()).toBe(
    200,
  );
  const login = await page.request.post('/api/v1/auth/login', {
    data: { email: user.email, password: user.password },
  });
  expect(login.status()).toBe(200);
  await resetRateLimits();
  return user;
}

/** A signed-in member who filled the profile and took the Developer role. */
export async function signUpDeveloper(page: Page, prefix: string) {
  const user = await signUpVerified(page, prefix);
  const profile = await page.request.patch('/api/v1/me', {
    data: {
      displayName: 'Тест хөгжүүлэгч',
      bio: 'E2E тестийн хөгжүүлэгч',
      skills: ['TypeScript'],
      githubUrl: 'https://github.com/e2e-dev',
    },
  });
  expect(profile.status()).toBe(200);
  expect((await page.request.post('/api/v1/me/developer')).status()).toBe(200);
  return user;
}

/** A platform admin (made with the server command) whose session passed two-factor. */
export async function signUpModerator(page: Page) {
  const user = await signUpVerified(page, 'mod');
  execFileSync(
    process.execPath,
    [path.join(root, 'apps/api/dist/cli/grant-platform-admin.js'), user.email, 'E2E шалгагч'],
    { cwd: root, stdio: 'pipe' },
  );
  const setup = await page.request.post('/api/v1/auth/2fa/setup');
  expect(setup.status()).toBe(200);
  const { secret } = (await setup.json()) as { secret: string };
  const enable = await page.request.post('/api/v1/auth/2fa/enable', {
    data: { code: totpCode(secret, totpStep(Date.now())) },
  });
  expect(enable.status()).toBe(200);
  return user;
}
