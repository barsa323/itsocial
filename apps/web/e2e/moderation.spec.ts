/**
 * Step 5 acceptance through the real web app, API and worker:
 *   - a member reports; a moderator hides, takes down and closes reports from /admin, and every
 *     action shows in the audit log;
 *   - search finds Mongolian words typed with another ending;
 *   - notifications reach the people concerned.
 */
import { messages } from '@itp/i18n';
import type { AppDetail, UploadTarget } from '@itp/types';
import { expect, type Page, test } from '@playwright/test';
import { resetRateLimits, signUpDeveloper, signUpModerator, signUpVerified } from './support';

test.beforeEach(async () => {
  await resetRateLimits();
});

const tag = () => `e2e${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const CLEAN_ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);

/** Fills the reason of an action button that was just opened and confirms it. */
async function confirmAction(page: Page, action: string, reason: string) {
  const form = page.getByTestId(`action-${action}`);
  await form.getByLabel(messages.admin.reason).fill(reason);
  await form.getByRole('button', { name: messages.admin.confirm }).click();
  await expect(page.getByText(messages.admin.done)).toBeVisible();
}

async function bell(page: Page) {
  return page.getByTestId('notification-bell').locator('visible=true').first();
}

test('a report leads to a hidden post, closed reports and an audit entry', async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const word = tag();
  await signUpVerified(page, 'auth');
  const created = await page.request.post('/api/v1/posts', {
    data: { type: 'blog', title: `${word} Зар сурталчилгаа`, body: 'Хямд бараа авна уу' },
  });
  expect(created.status()).toBe(201);
  const { id: postId } = (await created.json()) as { id: string };

  // Another member reports it from the post page.
  const reporterContext = await browser.newContext();
  const reporter = await reporterContext.newPage();
  await signUpVerified(reporter, 'rep');
  await reporter.goto(`/posts/${postId}`);
  await reporter.getByRole('button', { name: messages.report.button }).first().click();
  await reporter.getByLabel(messages.report.reason).selectOption('spam');
  await reporter.getByLabel(messages.report.details).fill('Сайтын сэдэвтэй холбоогүй зар');
  await reporter.getByRole('button', { name: messages.report.submit }).click();
  await expect(reporter.getByText(messages.report.sent)).toBeVisible();

  // A moderator opens the panel: /admin starts on the reports.
  const modContext = await browser.newContext();
  const mod = await modContext.newPage();
  await signUpModerator(mod);
  await mod.goto('/admin');
  await expect(mod).toHaveURL(/\/admin\/reports$/);
  const group = mod.getByTestId('report-group').filter({ hasText: word });
  await expect(group).toBeVisible();
  await expect(group).toContainText(messages.report.reasons.spam);
  await expect(group).toContainText('Сайтын сэдэвтэй холбоогүй зар');

  await group.getByRole('button', { name: messages.admin.actions.hide, exact: true }).click();
  await confirmAction(mod, 'hide', 'Зар сурталчилгааны дүрэм зөрчсөн');
  await group.getByLabel(messages.admin.reports.note).fill('Нуусан, зар байсан');
  await group.getByRole('button', { name: messages.admin.reports.resolve }).click();
  await expect(mod.getByTestId('report-group').filter({ hasText: word })).toHaveCount(0);

  // Visitors no longer see the post.
  expect((await request.get(`/api/v1/posts/${postId}`)).status()).toBe(404);

  // Both decisions are in the audit log, with their reasons.
  await mod.getByRole('link', { name: messages.admin.tabs.audit, exact: true }).click();
  await mod.getByLabel(messages.admin.audit.filter).fill(postId);
  await mod.getByRole('button', { name: messages.admin.audit.filter }).click();
  const entries = mod.getByTestId('audit-entry');
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toContainText(messages.admin.audit.labels.report_resolved);
  await expect(entries.nth(1)).toContainText(messages.admin.actions.hide);
  await expect(entries.nth(1)).toContainText('Зар сурталчилгааны дүрэм зөрчсөн');

  // The author and the reporter are told.
  await page.goto('/notifications');
  await expect(page.getByTestId('notification').first()).toContainText(word);
  await expect(page.getByTestId('notification').first()).toContainText(
    'Зар сурталчилгааны дүрэм зөрчсөн',
  );
  await reporter.goto('/notifications');
  await expect(reporter.getByTestId('notification').first()).toContainText(
    messages.notifications.kinds.report_resolved.split('{')[0]!,
  );
  await reporterContext.close();
  await modContext.close();
});

test('a moderator suspends downloads and takes a published version down', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const word = tag();
  await signUpDeveloper(page, 'tdev');
  const app = await page.request.post('/api/v1/apps', {
    data: {
      name: `${word} Хэрэгсэл`,
      slug: word,
      summary: 'Буулгах туршилтын программ',
      category: 'utilities',
    },
  });
  expect(app.status()).toBe(201);
  const { id: appId } = (await app.json()) as AppDetail;
  const version = await page.request.post(`/api/v1/apps/${appId}/versions`, {
    data: { version: '1.0.0' },
  });
  const { id: versionId } = (await version.json()) as { id: string };
  const targetRes = await page.request.post(`/api/v1/versions/${versionId}/upload-url`, {
    data: { platform: 'windows', fileName: 'tool.zip', size: CLEAN_ZIP.length },
  });
  const target = (await targetRes.json()) as UploadTarget;
  const put = await fetch(target.uploadUrl, {
    method: 'PUT',
    headers: target.headers,
    body: CLEAN_ZIP,
  });
  expect(put.status).toBe(200);
  expect((await page.request.post(`/api/v1/versions/${versionId}/submit`)).status()).toBe(200);
  const statusOf = async () =>
    ((await (await page.request.get(`/api/v1/apps/${word}`)).json()) as AppDetail).versions[0]
      ?.status;
  await expect.poll(statusOf, { timeout: 60_000 }).toBe('published');

  const modContext = await browser.newContext();
  const mod = await modContext.newPage();
  await signUpModerator(mod);

  // A member downloads it, then reports it as malware.
  const memberContext = await browser.newContext();
  const member = await memberContext.newPage();
  await signUpVerified(member, 'tmem');
  expect((await member.request.post(`/api/v1/files/${target.fileId}/download-url`)).status()).toBe(
    200,
  );
  await member.goto(`/apps/${word}`);
  await member.getByRole('button', { name: messages.report.button }).click();
  await member.getByLabel(messages.report.reason).selectOption('malware');
  await member.getByRole('button', { name: messages.report.submit }).click();
  await expect(member.getByText(messages.report.sent)).toBeVisible();

  await mod.goto('/admin/reports');
  const group = mod.getByTestId('report-group').filter({ hasText: word });
  await expect(group).toContainText(messages.report.reasons.malware);
  await group.getByRole('button', { name: messages.admin.actions.suspend_downloads }).click();
  await confirmAction(mod, 'suspend_downloads', 'Гомдлыг шалгах хүртэл түр хаав');
  await expect(group).toContainText(messages.admin.reports.suspended);
  expect((await member.request.post(`/api/v1/files/${target.fileId}/download-url`)).status()).toBe(
    409,
  );

  await group.getByRole('button', { name: messages.admin.actions.take_down }).click();
  await expect(mod.getByText(messages.admin.takeDownWarning)).toBeVisible();
  await confirmAction(mod, 'take_down', 'Хортой код агуулсан нь батлагдсан');
  await expect(group).toContainText(messages.versionStatus.taken_down);
  expect((await member.request.post(`/api/v1/files/${target.fileId}/download-url`)).status()).toBe(
    404,
  );

  // The developer is told, with the reason.
  await page.goto('/notifications');
  await expect(page.getByTestId('notification').first()).toContainText(
    'Хортой код агуулсан нь батлагдсан',
  );
  await memberContext.close();
  await modContext.close();
});

test('search finds Mongolian words typed with another ending', async ({ page }) => {
  const word = tag();
  await signUpVerified(page, 'srch');
  const created = await page.request.post('/api/v1/posts', {
    data: { type: 'blog', title: `${word} Докер суулгах заавар`, body: 'Алхам алхмаар' },
  });
  expect(created.status()).toBe(201);

  await page.goto('/search');
  const main = page.getByRole('main');
  await main.getByLabel(messages.search.label).fill(`${word} докерийг`);
  await main.getByRole('button', { name: messages.search.submit, exact: true }).click();
  await expect(page).toHaveURL(/\/search\?q=/);
  await expect(page.getByTestId('post-card').filter({ hasText: word })).toBeVisible();

  await page.getByRole('link', { name: messages.search.types.posts, exact: true }).click();
  await expect(page.getByTestId('post-card').filter({ hasText: word })).toBeVisible();
  const missing = `${word} байхгүйүг`;
  await page.goto(`/search?q=${encodeURIComponent(missing)}`);
  await expect(page.getByText(messages.search.empty.replace('{q}', missing))).toBeVisible();
});

test('the asker is notified of an answer and can mark it read', async ({ page, browser }) => {
  const word = tag();
  await signUpVerified(page, 'ask');
  const q = await page.request.post('/api/v1/posts', {
    data: { type: 'question', title: `${word} Nginx тохиргоо`, body: 'Тусална уу' },
  });
  const { id } = (await q.json()) as { id: string };

  const helperContext = await browser.newContext();
  const helper = await helperContext.newPage();
  await signUpVerified(helper, 'help');
  expect(
    (
      await helper.request.post(`/api/v1/posts/${id}/answers`, { data: { body: 'Ингэж хий' } })
    ).status(),
  ).toBe(201);
  await helperContext.close();

  await page.goto('/');
  const link = await bell(page);
  await expect(link).toHaveAccessibleName(messages.notifications.bell.replace('{count}', '1'));
  await page.goto('/notifications');
  const item = page.getByTestId('notification').filter({ hasText: word });
  await expect(item).toBeVisible();
  await item.getByRole('button', { name: messages.notifications.markRead }).click();
  await expect(item.getByRole('button', { name: messages.notifications.markRead })).toHaveCount(0);
  await expect(page.getByRole('button', { name: messages.notifications.markAll })).toBeDisabled();
  await item.getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/questions/${id}`));
});
