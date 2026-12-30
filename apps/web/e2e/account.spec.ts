/**
 * The whole account flow through the real web app, API, worker and Mailpit:
 * register → read the email in Mailpit → verify → sign in → edit the profile → become a
 * developer → see the public profile → sign out.
 */
import { messages } from '@itp/i18n';
import { AUTH_COOKIES } from '@itp/types';
import { expect, test } from '@playwright/test';
import { newUser, readEmail, resetRateLimits, visible } from './support';

test.beforeEach(async () => {
  await resetRateLimits();
});

test('register, verify by email, sign in, edit profile and become a developer', async ({
  page,
  context,
}) => {
  const user = newUser('e2e');

  await page.goto('/register');
  await page.getByLabel(messages.form.email).fill(user.email);
  await page.getByLabel(messages.form.username).fill(user.username);
  await page.getByLabel(messages.form.password).fill(user.password);
  await page.getByRole('button', { name: messages.auth.registerSubmit }).click();
  await expect(page.getByRole('status')).toHaveText(messages.auth.registerDone);

  const email = await readEmail(user.email);
  expect(email).toContain(user.username);
  const link = /https?:\/\/\S+\/verify-email\?token=[\w-]+/.exec(email)?.[0];
  expect(link, 'verification link in the email').toBeTruthy();

  await page.goto(link!);
  await expect(page.getByRole('status')).toHaveText(messages.auth.verifyDone);
  // The one-time token is removed from the address bar right away.
  expect(page.url()).not.toContain('token=');

  await page.getByRole('link', { name: messages.auth.goToLogin }).click();
  await page.getByLabel(messages.form.email).fill(user.email);
  await page.getByLabel(messages.form.password).fill(user.password);
  await page.getByRole('button', { name: messages.auth.loginSubmit }).click();
  await expect(page.getByText(`@${user.username}`).locator('visible=true').first()).toBeVisible();

  const cookies = await context.cookies();
  const access = cookies.find((c) => c.name === AUTH_COOKIES.access);
  const refresh = cookies.find((c) => c.name === AUTH_COOKIES.refresh);
  expect(access?.httpOnly).toBe(true);
  expect(refresh?.httpOnly).toBe(true);
  expect(refresh?.path).toBe('/api/v1/auth');

  await page.goto('/settings');
  await page.getByLabel(messages.settings.displayName).fill('Тест Хэрэглэгч');
  await page.getByLabel(messages.settings.bio).fill('Өгөгдлийн сангийн инженер.');
  await page.getByLabel(messages.settings.skills).fill('PostgreSQL, Go');
  await page.getByRole('button', { name: messages.settings.save }).click();
  await expect(page.getByRole('status').filter({ hasText: messages.form.saved })).toBeVisible();

  await page.getByRole('button', { name: messages.settings.developerSubmit }).click();
  await expect(page.getByText(messages.settings.developerAlready)).toBeVisible();

  await page.goto(`/u/${user.username}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Тест Хэрэглэгч');
  await expect(page.getByText('Өгөгдлийн сангийн инженер.')).toBeVisible();
  await expect(page.getByText(messages.badges.developer, { exact: true })).toBeVisible();
  await expect(page.getByText('PostgreSQL', { exact: true })).toBeVisible();

  await page.getByText(`@${user.username}`).locator('visible=true').first().click();
  await page.getByRole('button', { name: messages.nav.logout }).locator('visible=true').click();
  await expect(visible(page, page.getByRole('link', { name: messages.nav.login }))).toBeVisible();
  expect((await context.cookies()).find((c) => c.name === AUTH_COOKIES.access)).toBeUndefined();
});

test('settings send visitors to the login page and back', async ({ page }) => {
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login\?next=%2Fsettings$/);
});

test('an unknown profile shows a not-found page', async ({ page }) => {
  const res = await page.goto('/u/no_such_user_here');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(messages.profile.notFoundTitle);
});

test('pages send security headers; token pages send no referrer', async ({ request }) => {
  const home = await request.get('/');
  expect(home.headers()['x-frame-options']).toBe('DENY');
  expect(home.headers()['x-content-type-options']).toBe('nosniff');
  const verify = await request.get('/verify-email');
  expect(verify.headers()['referrer-policy']).toBe('no-referrer');
});
