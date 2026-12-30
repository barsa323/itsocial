/**
 * Post images through the real web app, API, worker, ClamAV and file store (DECISIONS.md, Z1):
 * pick a picture → it is uploaded, scanned and re-encoded → the post shows it to everyone,
 * from the file store, within the page's Content-Security-Policy.
 */
import { messages } from '@itp/i18n';
import { expect, test } from '@playwright/test';
import { resetRateLimits, signUpVerified } from './support';

test.beforeEach(async () => {
  await resetRateLimits();
});

/** A real 1×1 PNG: the worker decodes and re-encodes it. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('a picture in a post is scanned, then shown to everyone', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const violations: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /Content Security Policy/i.test(msg.text())) {
      violations.push(msg.text());
    }
  });

  await signUpVerified(page, 'img');
  await page.goto('/posts/new');
  const title = `Зурагтай нийтлэл ${Date.now().toString(36)}`;
  await page.getByLabel(messages.post.title).fill(title);
  await page.locator('#body').fill('Шинэ ширээний зураг.');

  // A file that is not a picture is stopped in the browser, before any upload.
  await page.getByTestId('image-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello'),
  });
  const picked = page.getByTestId('picked-image');
  await expect(picked).toHaveCount(1);
  await expect(picked.first()).toHaveAttribute('data-status', 'error');
  await expect(picked.first()).toContainText(messages.errors.IMAGE_TYPE_NOT_ALLOWED);
  await picked.first().getByRole('button', { name: messages.post.images.remove }).click();
  await expect(picked).toHaveCount(0);

  await page.getByTestId('image-input').setInputFiles({
    name: 'desk.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(picked).toHaveCount(1);
  // Uploaded, scanned by ClamAV and re-encoded by the worker.
  await expect(picked.first()).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
  await picked.first().getByLabel(messages.post.images.alt).fill('Ширээ');
  await page.getByRole('button', { name: messages.post.publish }).click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
  const postUrl = new URL(page.url()).pathname;

  const image = page.getByTestId('post-images').getByRole('img', { name: 'Ширээ' });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);

  // Opens large, closes with Escape.
  await image.click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // Someone not signed in sees the same picture.
  const visitorContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const visitor = await visitorContext.newPage();
  await visitor.goto(postUrl);
  const seen = visitor.getByTestId('post-images').getByRole('img', { name: 'Ширээ' });
  await expect(seen).toBeVisible();
  await expect.poll(() => seen.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
  await visitorContext.close();

  expect(violations).toEqual([]);
});
