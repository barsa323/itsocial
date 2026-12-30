/**
 * Post images in detail (DECISIONS.md, Z1–Z11): several pictures, the large view, the location a
 * phone writes into a photo, and what the editor does when something goes wrong midway.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { messages } from '@itp/i18n';
import { expect, type Page, test } from '@playwright/test';
import { resetRateLimits, signUpVerified } from './support';

const m = messages.post.images;
const fixture = (name: string) => path.join(__dirname, 'fixtures', name);
/** A phone photo held upright (800×600 stored, orientation 6) with a GPS position and a name. */
const PHONE = 'phone-gps.jpg';
const TYPES: Record<string, string> = { jpg: 'jpeg', png: 'png', webp: 'webp', gif: 'gif' };

test.beforeEach(async () => {
  await resetRateLimits();
});

const tiles = (page: Page) => page.getByTestId('picked-image');
const ready = (page: Page) => page.locator('[data-testid="picked-image"][data-status="ready"]');

/** Uploads through the API as the browser does and waits until the worker has made it ready. */
async function uploadReady(page: Page, name: string): Promise<string> {
  const buffer = readFileSync(fixture(name));
  const contentType = `image/${TYPES[name.split('.').pop()!]}`;
  const res = await page.request.post('/api/v1/images/upload-url', {
    data: { contentType, size: buffer.length },
  });
  expect(res.status()).toBe(200);
  const target = (await res.json()) as {
    image: { id: string };
    uploadUrl: string;
    headers: Record<string, string>;
  };
  const put = await fetch(target.uploadUrl, {
    method: 'PUT',
    headers: target.headers,
    body: buffer,
  });
  expect(put.status).toBe(200);
  const url = `/api/v1/images/${target.image.id}`;
  expect((await page.request.post(`${url}/complete`, { data: {} })).status()).toBe(200);
  await expect
    .poll(async () => ((await (await page.request.get(url)).json()) as { status: string }).status, {
      timeout: 30_000,
    })
    .toBe('ready');
  return target.image.id;
}

/** Puts an image back in a state the worker passes through too quickly to observe. */
function setImageStatus(id: string, status: 'scanning' | 'rejected'): void {
  const code = `
    import { createPrismaClient } from '@itp/db';
    const prisma = createPrismaClient(process.env.DATABASE_URL);
    const [id, status] = process.argv.slice(-2);
    await prisma.postImage.update({ where: { id }, data: { status } });
    await prisma.$disconnect();`;
  execFileSync(process.execPath, ['--input-type=module', '-e', code, '--', id, status], {
    cwd: path.resolve(__dirname, '../../api'),
    stdio: 'pipe',
  });
}

test('one to four pictures: layout, large view, and no location left in the file', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signUpVerified(page, 'grid');
  const names = [PHONE, 'wide.png', 'tall.webp', 'square.gif'];
  const ids = await Promise.all(names.map((name) => uploadReady(page, name)));
  const images = ids.map((id, i) => ({ id, alt: `Зураг ${i + 1}` }));
  const created = await page.request.post('/api/v1/posts', {
    data: { type: 'blog', title: 'Дөрвөн зураг', body: 'Агуулга', images },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const grid = page.getByTestId('post-images');

  for (const count of [4, 3, 2, 1]) {
    const patched = await page.request.patch(`/api/v1/posts/${id}`, {
      data: { images: images.slice(0, count) },
    });
    expect(patched.status()).toBe(200);
    await page.goto(`/posts/${id}`);
    await expect(grid.getByRole('img')).toHaveCount(count);
    await expect
      .poll(() =>
        grid
          .getByRole('img')
          .evaluateAll((all) => all.every((el) => (el as HTMLImageElement).naturalWidth > 1)),
      )
      .toBe(true);
    // No picture spills out of the grid or over another, and the page does not scroll sideways.
    const boxes = await grid.evaluate((el) =>
      [el, ...el.querySelectorAll('img')].map((x) => {
        const r = x.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }),
    );
    const [outer, ...inner] = boxes;
    for (const [n, box] of inner.entries()) {
      expect(box.right - box.left, `width ${count}/${n}`).toBeGreaterThan(40);
      expect(box.bottom - box.top, `height ${count}/${n}`).toBeGreaterThan(40);
      expect(box.right).toBeLessThanOrEqual(outer!.right + 1);
      expect(box.bottom).toBeLessThanOrEqual(outer!.bottom + 1);
      for (const other of inner.slice(n + 1)) {
        const apart =
          other.left >= box.right - 1 ||
          other.top >= box.bottom - 1 ||
          box.left >= other.right - 1 ||
          box.top >= other.bottom - 1;
        expect(apart, `overlap with ${count} pictures`).toBe(true);
      }
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await grid.screenshot({ path: test.info().outputPath(`grid-${count}.png`) });

    if (count !== 4) continue;
    // The large view: arrow keys and buttons go round, a click beside the picture closes it.
    await grid.getByRole('button').nth(3).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.getByText('4 / 4')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByText('1 / 4')).toBeVisible();
    await dialog.getByRole('button', { name: m.previous }).click();
    await expect(dialog.getByText('4 / 4')).toBeVisible();
    await dialog.getByRole('button', { name: m.previous }).click();
    await expect(dialog.getByText('3 / 4')).toBeVisible();
    await expect(dialog.getByRole('img')).toBeInViewport({ ratio: 0.99 });
    await expect(dialog.getByRole('button', { name: messages.common.close })).toBeInViewport({
      ratio: 0.99,
    });
    await page.screenshot({ path: test.info().outputPath('large.png') });
    await page.mouse.click(4, 4);
    await expect(dialog).toHaveCount(0);
    await expect(grid.getByRole('button').nth(3)).toBeFocused();
  }

  // What visitors download: turned upright, without the position or the name.
  const original = readFileSync(fixture(PHONE)).toString('latin1');
  expect(original).toContain('Exif');
  expect(original).toContain('Bat Dorj');
  const image = grid.getByRole('img');
  const size = await image.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]);
  expect(size).toEqual([600, 800]);
  const signed = (await image.getAttribute('src'))!;
  const served = Buffer.from(await (await fetch(signed)).arrayBuffer()).toString('latin1');
  expect(served.length).toBeGreaterThan(500);
  expect(served).not.toContain('Exif');
  expect(served).not.toContain('Bat Dorj');
  // Without the signature the store gives nothing.
  expect((await fetch(signed.split('?')[0]!)).status).toBe(403);

  await page.goto('/');
  const card = page.getByTestId('post-card').filter({ hasText: 'Дөрвөн зураг' }).first();
  await expect(card.getByRole('img', { name: 'Зураг 1' })).toBeVisible();
  await card.screenshot({ path: test.info().outputPath('card.png') });
});

test('a refused file takes no place, and one note says when there are too many', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signUpVerified(page, 'slots');
  await page.goto('/posts/new');
  const input = page.getByTestId('image-input');
  await input.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello'),
  });
  await expect(tiles(page)).toHaveCount(1);
  await input.setInputFiles([PHONE, 'wide.png', 'tall.webp', 'square.gif'].map(fixture));
  await expect(ready(page)).toHaveCount(4, { timeout: 30_000 });
  await expect(page.getByText(m.tooMany)).toHaveCount(0);
  await expect(input).toBeDisabled();
  await page.getByTestId('image-picker').screenshot({ path: test.info().outputPath('picker.png') });

  for (let round = 0; round < 2; round += 1) {
    await ready(page).first().getByRole('button', { name: m.remove }).click();
    await expect(ready(page)).toHaveCount(3);
    await input.setInputFiles([fixture('wide.png'), fixture('tall.webp')]);
    await expect(ready(page)).toHaveCount(4, { timeout: 30_000 });
    await expect(page.getByText(m.tooMany)).toHaveCount(1);
  }
});

test('removing a picture stops its upload', async ({ page }) => {
  await signUpVerified(page, 'abort');
  await page.goto('/posts/new');
  // Hold the upload to the file store, as a slow connection would.
  await page.route(
    (url) => url.pathname.includes('/images/') && url.searchParams.has('X-Amz-Signature'),
    () => undefined,
  );
  const started = page.waitForRequest((r) => r.method() === 'PUT');
  await page.getByTestId('image-input').setInputFiles(fixture(PHONE));
  await started;
  const stopped = page.waitForEvent('requestfailed', {
    predicate: (r) => r.method() === 'PUT',
    timeout: 5_000,
  });
  await tiles(page).getByRole('button', { name: m.remove }).click();
  await stopped;
  await expect(tiles(page)).toHaveCount(0);
});

test('a picture refused while its post is being edited does not block saving', async ({ page }) => {
  test.setTimeout(90_000);
  await signUpVerified(page, 'edit');
  const image = await uploadReady(page, 'wide.png');
  const created = await page.request.post('/api/v1/posts', {
    data: { type: 'blog', title: 'Засах нийтлэл', body: 'Агуулга', images: [{ id: image }] },
  });
  const { id } = (await created.json()) as { id: string };

  setImageStatus(image, 'scanning');
  await page.goto(`/posts/${id}`);
  await expect(page.getByTestId('image-pending')).toHaveText(m.scanning);
  await expect(page.getByText(m.pendingNote)).toBeVisible();

  await page.goto(`/posts/${id}/edit`);
  await expect(tiles(page)).toHaveAttribute('data-status', 'scanning');
  setImageStatus(image, 'rejected');
  await expect.soft(tiles(page)).toHaveAttribute('data-status', 'rejected', { timeout: 10_000 });

  await page.goto(`/posts/${id}`);
  await expect(page.getByTestId('image-pending')).toHaveText(m.rejected);
  // It will not appear later, so the note must not say so.
  await expect.soft(page.getByText(m.pendingNote)).toHaveCount(0);

  await page.goto(`/posts/${id}/edit`);
  await page.getByRole('button', { name: messages.post.save }).click();
  await expect(page).toHaveURL(new RegExp(`/posts/${id}$`));
});
