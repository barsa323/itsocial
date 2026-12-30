/**
 * Questions and answers through the real web app and API, with two separate people:
 * ask (with hostile Markdown) → answer from another account → only the asker can accept.
 */
import { messages } from '@itp/i18n';
import { expect, test } from '@playwright/test';
import { resetRateLimits, signUpVerified } from './support';

test.beforeEach(async () => {
  await resetRateLimits();
});

const HOSTILE_BODY = [
  'Docker дээр Postgres асаахад алдаа гарч байна.',
  '',
  '<script>window.__xss = 1</script>',
  '<img src=x onerror="window.__xss = 2">',
  '',
  '[энд дар](javascript:window.__xss=3)',
  '',
  '```sh',
  'docker compose up -d postgres',
  '```',
].join('\n');

test('ask, answer from another account, and only the asker accepts', async ({ page, browser }) => {
  await signUpVerified(page, 'ask');
  const tag = `e2e${Date.now().toString(36)}`;
  const title = `Postgres асахгүй байна ${tag}`;

  await page.goto('/posts/new?type=question');
  await page.getByLabel(messages.post.title).fill(title);
  await page.locator('#body').fill(HOSTILE_BODY);
  await page.getByLabel(messages.post.tags).fill(`${tag}, docker`);
  await page.getByRole('button', { name: messages.post.publish }).click();
  await expect(page).toHaveURL(/\/questions\/[0-9a-f-]{36}$/);
  const questionUrl = new URL(page.url()).pathname;
  const questionId = questionUrl.split('/').pop()!;

  // User Markdown is shown as content, never run as code.
  const body = page.locator('.markdown').first();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(body.locator('pre code')).toContainText('docker compose up -d postgres');
  await expect(body.locator('script, img, iframe')).toHaveCount(0);
  // The javascript: address is removed: the link text stays, the link goes nowhere.
  expect((await body.getByText('энд дар').getAttribute('href')) ?? '').not.toMatch(/javascript:/i);
  expect(
    await page.evaluate(() => (window as unknown as { __xss?: number }).__xss),
  ).toBeUndefined();

  // A second person, in a separate browser context, answers, likes and comments.
  const helperContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const helper = await helperContext.newPage();
  await signUpVerified(helper, 'help');
  await helper.goto(questionUrl);
  await helper.locator('#answer-body').fill('`docker compose logs postgres` гэж шалгаарай.');
  await helper.getByRole('button', { name: messages.questions.submitAnswer }).click();
  await expect(helper.getByTestId('answer')).toHaveCount(1);
  await expect(helper.getByRole('button', { name: messages.questions.accept })).toHaveCount(0);

  const like = helper.getByRole('button', { name: messages.post.like }).first();
  await like.click();
  await expect(helper.locator('button[aria-pressed="true"]').first()).toBeVisible();

  await helper
    .getByRole('button', { name: /Сэтгэгдэл харах/ })
    .first()
    .click();
  await helper
    .getByLabel(messages.comments.placeholder)
    .first()
    .fill('Нэмэлт мэдээлэл хэрэгтэй байна');
  await helper.getByRole('button', { name: messages.comments.submit }).first().click();
  await expect(helper.getByTestId('comment')).toContainText('Нэмэлт мэдээлэл хэрэгтэй байна');

  // The server refuses the helper too, whatever the page shows.
  const answers = await helper.request.get(`/api/v1/posts/${questionId}/answers`);
  const answerId = ((await answers.json()) as { items: { id: string }[] }).items[0]!.id;
  const refused = await helper.request.post(`/api/v1/answers/${answerId}/accept`);
  expect(refused.status()).toBe(403);
  expect(((await refused.json()) as { code: string }).code).toBe('NOT_QUESTION_OWNER');
  await helperContext.close();

  // The asker accepts the answer.
  await page.reload();
  await page.getByRole('button', { name: messages.questions.accept }).click();
  await expect(
    page.getByTestId('answer').getByText(`✓ ${messages.questions.accepted}`),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByTestId('answer').getByText(`✓ ${messages.questions.accepted}`),
  ).toBeVisible();
  await expect(page.getByText(messages.questions.acceptedBadge).first()).toBeVisible();

  // The question is listed under its tag and in the latest feed.
  await page.goto(`/tags/${tag}`);
  await expect(page.getByRole('link', { name: title })).toBeVisible();
  await page.goto('/questions');
  await expect(page.getByRole('link', { name: title })).toBeVisible();
});

test('visitors can read but are sent to sign in before writing', async ({ page }) => {
  await page.goto('/questions');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(messages.questions.title);
  await page.goto('/posts/new?type=question');
  await expect(page).toHaveURL(/\/login\?next=%2Fposts%2Fnew/);
});

test('unknown posts and tags show a Mongolian not-found page', async ({ page }) => {
  const post = await page.goto('/posts/00000000-0000-7000-8000-000000000000');
  expect(post?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(messages.post.notFoundTitle);
  const tag = await page.goto('/tags/no-such-tag-e2e');
  expect(tag?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(messages.common.notFoundTitle);
});
