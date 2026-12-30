/**
 * "Continue with Google" in the browser, through the real web app and API and a stand-in for Google
 * (apps/api/test/support/fake-google.ts). The rules themselves are tested in the API.
 */
import { messages } from '@itp/i18n';
import { expect, type Page, test } from '@playwright/test';
import { newUser, resetRateLimits, visible } from './support';

test.skip(!!process.env.E2E_BEHIND_PROXY, 'a deployment never accepts the stand-in for Google');
test.beforeEach(async () => {
  await resetRateLimits();
});

async function chooseAccount(page: Page, email: string) {
  await page.getByRole('link', { name: messages.auth.google }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
}

test('sign up with Google, sign out, and come straight back in', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (msg) => {
    if (/Content Security Policy/i.test(msg.text())) violations.push(msg.text());
  });
  const { username } = newUser('goo');
  const email = `${username}@gmail.com`;

  await page.goto('/register');
  // The other way, with an own password, stays on the same page.
  await expect(page.getByLabel(messages.form.password)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('register.png') });
  await chooseAccount(page, email);
  await expect(page).toHaveURL(/\/google\?next=%2F$/);
  await expect(page.getByText(email)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('username.png') });
  await page.getByLabel(messages.form.username).fill('admin');
  await page.getByRole('button', { name: messages.auth.registerSubmit }).click();
  await expect(page.getByText(messages.errors.USERNAME_RESERVED)).toBeVisible();
  await page.getByLabel(messages.form.username).fill(username);
  await page.getByRole('button', { name: messages.auth.registerSubmit }).click();
  await expect(page).toHaveURL(/localhost:\d+\/$/);
  const account = page.getByText(`@${username}`).locator('visible=true').first();
  await expect(account).toBeVisible();

  await account.click();
  await page.getByRole('button', { name: messages.nav.logout }).locator('visible=true').click();
  await expect(visible(page, page.getByRole('link', { name: messages.nav.login }))).toBeVisible();

  await page.goto('/login?next=/settings');
  await chooseAccount(page, email);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByLabel(messages.settings.displayName)).toHaveValue(username);
  expect(violations).toEqual([]);
});

test('cancelling, an unsupported address and an old page are explained', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('link', { name: messages.auth.google }).click();
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await chooseAccount(page, 'someone@example.com');
  await expect(page.getByText(messages.errors.GOOGLE_EMAIL_NOT_SUPPORTED)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('error.png') });

  await page.goto('/google');
  await expect(page.getByText(messages.errors.GOOGLE_EXPIRED)).toBeVisible();
});
