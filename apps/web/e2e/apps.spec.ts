/**
 * Step 4 acceptance, through the real web app, API, worker, SeaweedFS and ClamAV:
 *   - a clean file is scanned, published without a moderator and downloaded intact;
 *   - the EICAR test file is rejected and can never be downloaded;
 *   - a GitHub link is published at once, marked as not scanned, and opens the GitHub page.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { messages } from '@itp/i18n';
import type { AppDetail, UploadTarget } from '@itp/types';
import { expect, test } from '@playwright/test';
import { readEmail, resetRateLimits, signUpDeveloper } from './support';

test.beforeEach(async () => {
  await resetRateLimits();
});

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
/** An empty but valid ZIP archive: clean for any scanner. */
const CLEAN_ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);
/** The EICAR test file, built from two halves so this source is not flagged on the PC itself. */
const EICAR = Buffer.from(
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR' + '-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
  'latin1',
);

function uniqueSlug(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`;
}

test('a clean file is scanned, published and downloaded intact', async ({ page, request }) => {
  test.setTimeout(180_000);
  await signUpDeveloper(page, 'pub');
  const slug = uniqueSlug('e2e-clean');
  const name = `Цэвэр хэрэгсэл ${slug.slice(-6)}`;

  // Create the app and its first version through the publishing pages.
  await page.goto('/publish');
  await page.getByLabel(messages.publish.name).fill(name);
  await page.getByLabel(messages.publish.slug).fill(slug);
  await page.getByLabel(messages.publish.summary).fill('Цэвэр файлтай туршилтын программ');
  await page.getByRole('button', { name: messages.publish.create }).click();
  await expect(page).toHaveURL(new RegExp(`/publish/${slug}`));
  await expect(page.getByText(messages.publish.created)).toBeVisible();

  await page.getByLabel(messages.publish.version, { exact: true }).fill('1.0.0');
  await page.getByLabel(messages.publish.changelog).fill('Эхний хувилбар: үндсэн боломжууд');
  await page.getByRole('button', { name: messages.publish.createVersion }).click();
  const status = page.getByTestId('version-status');
  await expect(status).toHaveText(messages.versionStatus.draft);

  // Upload straight to storage through the signed link, then send it to the scanner.
  await page.getByLabel(messages.publish.file, { exact: true }).setInputFiles({
    name: 'tool.zip',
    mimeType: 'application/zip',
    buffer: CLEAN_ZIP,
  });
  await page.getByRole('button', { name: messages.publish.upload }).click();
  await expect(page.getByTestId('version-file')).toContainText('tool.zip');
  // Not public yet: visitors (no session) cannot see a draft.
  expect((await request.get(`/api/v1/apps/${slug}`)).status()).toBe(404);
  await page.getByRole('button', { name: messages.publish.submit }).click();

  // The worker scans it with ClamAV, copies the scanned bytes and publishes the version by itself.
  await expect(status).toHaveText(messages.versionStatus.published, { timeout: 60_000 });
  expect((await request.get(`/api/v1/apps/${slug}`)).status()).toBe(200);

  // The public page says what "virus scanned" means and shows the hash.
  await page.goto(`/apps/${slug}`);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByText(messages.badges.virusScanned, { exact: true })).toBeVisible();
  await expect(page.getByTestId('virus-note')).toHaveText(messages.badges.virusScannedNote);
  await expect(page.getByTestId('sha256')).toHaveText(sha256(CLEAN_ZIP));

  // The download is the exact bytes that were scanned.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: `${messages.apps.download}: tool.zip` }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('tool.zip');
  const saved = await readFile(await download.path());
  expect(sha256(saved)).toBe(sha256(CLEAN_ZIP));

  // It is listed in the catalogue.
  await page.goto(`/apps?q=${encodeURIComponent(name)}`);
  await expect(page.getByTestId('app-card').filter({ hasText: name })).toBeVisible();
});

test('the EICAR test file is rejected and can never be downloaded', async ({ page, request }) => {
  test.setTimeout(120_000);
  const dev = await signUpDeveloper(page, 'eicar');
  const slug = uniqueSlug('e2e-eicar');

  const app = await page.request.post('/api/v1/apps', {
    data: {
      name: 'EICAR туршилт',
      slug,
      summary: 'Вирусын туршилтын файлтай программ',
      category: 'security',
    },
  });
  expect(app.status()).toBe(201);
  const { id: appId } = (await app.json()) as AppDetail;
  const version = await page.request.post(`/api/v1/apps/${appId}/versions`, {
    data: { version: '1.0.0' },
  });
  const { id: versionId } = (await version.json()) as { id: string };
  const targetRes = await page.request.post(`/api/v1/versions/${versionId}/upload-url`, {
    data: { platform: 'windows', fileName: 'setup.exe', size: EICAR.length },
  });
  expect(targetRes.status()).toBe(200);
  const target = (await targetRes.json()) as UploadTarget;
  // Uploaded from the test process, so the file never touches the browser's disk.
  const put = await fetch(target.uploadUrl, {
    method: 'PUT',
    headers: target.headers,
    body: EICAR,
  });
  expect(put.status).toBe(200);
  expect((await page.request.post(`/api/v1/versions/${versionId}/submit`)).status()).toBe(200);

  // The developer sees the rejection and why.
  await page.goto(`/publish/${slug}`);
  await expect(page.getByTestId('version-status')).toHaveText(messages.versionStatus.rejected, {
    timeout: 60_000,
  });
  await expect(page.getByTestId('reject-reason')).toContainText(
    messages.apps.rejectCodes.virus_found,
  );
  await expect(page.getByTestId('version-file')).toContainText(messages.fileStatus.infected);
  await expect(page.getByRole('button', { name: messages.publish.submit })).toHaveCount(0);

  // The developer is told by email, with the reason.
  const email = await readEmail(dev.email, /1\.0\.0/);
  expect(email).toContain(`${messages.apps.scanResults.signature.split('{')[0]}`);

  // Nobody can get a link: not the owner, not anyone else.
  const link = await page.request.post(`/api/v1/files/${target.fileId}/download-url`);
  expect(link.status()).toBe(404);
  expect((await request.get(`/api/v1/apps/${slug}`)).status()).toBe(404);
  expect((await request.post(`/api/v1/files/${target.fileId}/download-url`)).status()).toBe(401);
});

test('a GitHub link is published, marked as not scanned, and opens GitHub', async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signUpDeveloper(page, 'ghl');
  const slug = uniqueSlug('e2e-github');
  const name = `Холбоостой хэрэгсэл ${slug.slice(-6)}`;
  const link = 'https://github.com/bat/my-tool';
  const app = await page.request.post('/api/v1/apps', {
    data: { name, slug, summary: 'GitHub холбоостой туршилтын программ', category: 'utilities' },
  });
  const { id: appId } = (await app.json()) as AppDetail;
  await page.request.post(`/api/v1/apps/${appId}/versions`, { data: { version: '1.0.0' } });

  await page.goto(`/publish/${slug}`);
  await page.getByLabel(messages.publish.sourceGithub, { exact: true }).check();
  const field = page.getByLabel(messages.publish.githubUrl);
  const add = page.getByRole('button', { name: messages.publish.addLink });
  await field.fill('https://example.com/tool.zip');
  await add.click();
  await expect(page.getByText(messages.errors.LINK_NOT_ALLOWED)).toBeVisible();
  await field.fill(link);
  await page.screenshot({ path: testInfo.outputPath('publish.png'), fullPage: true });
  await add.click();
  await expect(page.getByTestId('version-file')).toContainText(link);
  await page.getByRole('button', { name: messages.publish.submit }).click();
  const status = page.getByTestId('version-status');
  await expect(status).toHaveText(messages.versionStatus.published, { timeout: 60_000 });

  await page.goto(`/apps/${slug}`);
  await expect(page.getByTestId('github-notice')).toContainText(messages.apps.githubWarning);
  await expect(page.getByTestId('github-notice')).toContainText(messages.badges.notScanned);
  // Nothing on the page may suggest that this file was scanned.
  await expect(page.getByText(messages.badges.virusScanned, { exact: true })).toHaveCount(0);
  const button = page.getByRole('button', { name: `${messages.apps.githubDownload}: bat/my-tool` });
  await expect(button).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('app.png'), fullPage: true });

  // The real GitHub is never asked: the test answers in its place.
  await page
    .context()
    .route('https://github.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>GitHub</h1>' }),
    );
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.url().startsWith('https://github.com/')),
    button.click(),
  ]);
  expect(request.url()).toBe(link);
});
