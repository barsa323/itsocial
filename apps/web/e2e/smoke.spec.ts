import { loadRootEnvFile } from '@itp/config';
import { messages } from '@itp/i18n';
import { expect, test } from '@playwright/test';

loadRootEnvFile();
const appName = process.env.APP_NAME!;
const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

test('home page renders in Mongolian with the configured app name', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'mn');
  await expect(page).toHaveTitle(appName);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(messages.feed.title);
  // The brand link is in the left menu on desktop and in the top bar on phones.
  await expect(
    page.getByRole('link', { name: appName, exact: true }).locator('visible=true'),
  ).toHaveCount(1);
});

test('dark theme colours come from the design tokens', async ({ page }) => {
  await page.goto('/');
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(background).toBe('rgb(15, 17, 21)'); // #0F1115
});

test('anyone can switch to the light theme from the top bar, and it stays after a reload', async ({
  page,
}) => {
  await page.goto('/');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.getByRole('button', { name: messages.nav.themeToLight }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await background()).toBe('rgb(247, 248, 250)'); // #F7F8FA

  // The server reads the cookie, so the next page is light from its first paint.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.getByRole('button', { name: messages.nav.themeToDark }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await background()).toBe('rgb(15, 17, 21)');
});

test('main menu is visible: on the left for desktop, at the bottom for phones', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: messages.nav.mainMenu });
  const visible = menu.locator('visible=true');
  await expect(visible).toHaveCount(1);
  await expect(visible.getByRole('link', { name: messages.nav.home })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const box = await visible.boundingBox();
  const viewport = page.viewportSize()!;
  if (isMobile) expect(box!.y + box!.height).toBeGreaterThan(viewport.height - 5);
  else expect(box!.x).toBeLessThan(viewport.width / 3);
});

test('system status shows one of the known states', async ({ page }) => {
  await page.goto('/');
  const status = page.getByRole('status').locator('visible=true').first();
  await expect(status).toBeVisible();
  const state = await status.getAttribute('data-state');
  expect(['ok', 'error', 'unreachable']).toContain(state);
  await expect(status).toHaveText(messages.status[state as 'ok' | 'error' | 'unreachable']);
});

test('public API health exposes only the status', async ({ request }) => {
  const res = await request.get(`${apiUrl}/api/v1/health`);
  expect([200, 503]).toContain(res.status());
  const body = await res.json();
  expect(Object.keys(body)).toEqual(['status']);
  expect(['ok', 'error']).toContain(body.status);
});

test('API reports every dependency healthy when the full stack is up', async ({ request }) => {
  test.skip(process.env.EXPECT_HEALTHY !== '1', 'Set EXPECT_HEALTHY=1 when docker compose is up');
  const res = await request.get(`${apiUrl}/api/v1/health`);
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok' });
});
