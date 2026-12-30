/**
 * GET /search against real PostgreSQL: full-text search with prefix matching, Mongolian
 * endings, visibility rules and paging. Each test uses words unique to this run, so data from
 * other tests never matches.
 */
import type { SearchResults } from '@itp/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Account,
  bearer,
  createTestApp,
  enableTwoFactor,
  registerUser,
  resetRateLimits,
  type TestApp,
} from './support/app';

let t: TestApp;
let author: Account;
/** Latin letters only, so it is one search word on both sides. */
const run = `zq${Date.now()
  .toString(36)
  .replace(/\d/g, (d) => 'abcdefghij'[Number(d)]!)}`;

beforeAll(async () => {
  t = await createTestApp();
  author = await registerUser(t, { prefix: 'writer' });
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetRateLimits(t.redis);
});

async function post(type: string, title: string, body = 'Энгийн агуулга', by = author) {
  const res = await t.http.post('/api/v1/posts').set(bearer(by)).send({ type, title, body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
}

async function search(query: Record<string, string>): Promise<SearchResults> {
  const res = await t.http.get('/api/v1/search').query(query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as SearchResults;
}

describe('search', () => {
  it('finds Mongolian words typed with a different ending', async () => {
    const blog = await post('blog', `${run} Докер ашиглан PostgreSQL суулгах`);
    const question = await post(
      'question',
      `${run} серверийн тохиргоо`,
      'Nginx-ийг яаж тохируулах вэ?',
    );

    const one = await search({ q: `${run} докерийг`, type: 'posts' });
    expect(one.posts.map((p) => p.id)).toEqual([blog.id]);
    const two = await search({ q: `${run} суулгасан`, type: 'posts' });
    expect(two.posts.map((p) => p.id)).toEqual([blog.id]);
    // A word inside the body counts too; questions are listed apart from other posts.
    const three = await search({ q: `${run} nginx`, type: 'all' });
    expect(three.questions.map((p) => p.id)).toEqual([question.id]);
    expect(three.posts).toEqual([]);
  });

  it('follows edits: new words are found at once, old ones no longer', async () => {
    const blog = await post('blog', `${run} kubernetes кластер`);
    expect((await search({ q: `${run} kubernetes`, type: 'posts' })).posts).toHaveLength(1);

    const edited = await t.http
      .patch(`/api/v1/posts/${blog.id}`)
      .set(bearer(author))
      .send({ title: `${run} terraform модуль`, body: 'Шинэ агуулга' });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);

    expect((await search({ q: `${run} kubernetes`, type: 'posts' })).posts).toEqual([]);
    const found = await search({ q: `${run} terraform`, type: 'posts' });
    expect(found.posts.map((p) => p.id)).toEqual([blog.id]);
  });

  it('ranks a match in the title above a match in the body', async () => {
    const inTitle = await post('blog', `${run} prometheus хэмжүүр`);
    const inBody = await post('blog', `${run} бусад`, 'Энд prometheus гэж бичсэн');
    // Without ranking the newer post would come first, so this order proves the weights.
    const res = await search({ q: `${run} prometheus`, type: 'posts' });
    expect(res.posts.map((p) => p.id)).toEqual([inTitle.id, inBody.id]);
  });

  it('shows only what visitors may see', async () => {
    const hidden = await post('blog', `${run} нуугдсан нийтлэл hiddenword`);
    const mod = await registerUser(t, { prefix: 'mod' });
    await t.prisma.userRole.create({ data: { userId: mod.id, role: 'moderator' } });
    await enableTwoFactor(t, mod);
    expect((await search({ q: `${run} hiddenword` })).posts).toHaveLength(1);
    await t.http
      .post('/api/v1/admin/moderation')
      .set(bearer(mod))
      .send({ action: 'hide', targetType: 'post', targetId: hidden.id, reason: 'Спам' })
      .expect(200);
    expect((await search({ q: `${run} hiddenword` })).posts).toEqual([]);

    const suspended = await registerUser(t, { prefix: 'gone' });
    await post('blog', `${run} suspendedword`, 'текст', suspended);
    await t.prisma.user.update({ where: { id: suspended.id }, data: { status: 'suspended' } });
    expect((await search({ q: `${run} suspendedword` })).posts).toEqual([]);
  });

  it('finds published apps by their words, never drafts', async () => {
    const owner = await registerUser(t);
    for (const [index, status] of (['published', 'draft'] as const).entries()) {
      await t.prisma.app.create({
        data: {
          ownerId: owner.id,
          slug: `${run}-app-${index}`,
          name: `${run} Тооцоолуур ${index}`,
          summary: 'Санхүүгийн тооцоолол хийх хэрэгсэл',
          category: 'business',
          status,
          publishedAt: status === 'published' ? new Date() : null,
        },
      });
    }
    const res = await search({ q: `${run} санхүүгийн`, type: 'apps' });
    expect(res.apps.map((a) => a.slug)).toEqual([`${run}-app-0`]);
  });

  it('finds people by part of their name, without emails or unverified accounts', async () => {
    const person = await registerUser(t, { prefix: `${run}p` });
    await registerUser(t, { prefix: `${run}u`, verify: false });
    const res = await search({ q: run, type: 'users' });
    expect(res.users.map((u) => u.id)).toEqual([person.id]);
    expect(JSON.stringify(res)).not.toContain('@example.com');
  });

  it('pages through results with a cursor', async () => {
    for (let i = 0; i < 3; i += 1) await post('snippet', `${run} pagingword ${i}`);
    const first = await search({ q: `${run} pagingword`, type: 'posts', limit: '2' });
    expect(first.posts).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await search({
      q: `${run} pagingword`,
      type: 'posts',
      limit: '2',
      cursor: first.nextCursor!,
    });
    expect(second.posts).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    const ids = new Set([...first.posts, ...second.posts].map((p) => p.id));
    expect(ids.size).toBe(3);

    const wrongType = await t.http
      .get('/api/v1/search')
      .query({ q: run, type: 'apps', cursor: first.nextCursor! });
    expect(wrongType.status).toBe(400);
  });

  it('handles empty, symbol-only and hostile queries without errors', async () => {
    await t.http.get('/api/v1/search').expect(400);
    const symbols = await search({ q: '!!! ::: ***' });
    expect(symbols).toEqual({
      posts: [],
      questions: [],
      apps: [],
      users: [],
      tags: [],
      nextCursor: null,
    });
    await search({ q: `'); DROP TABLE posts; -- <-> & | !` });
    await search({ q: '%_\\' });
    await t.http
      .get('/api/v1/search')
      .query({ q: 'x'.repeat(101) })
      .expect(400);
  });
});
