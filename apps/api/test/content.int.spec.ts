/**
 * Posts, questions and answers, comments, reactions, tags and the feed, against real
 * PostgreSQL and Redis. Run with `pnpm test:integration` after `pnpm infra:up`.
 */
import type { PostDetail, PostSummary } from '@itp/types';
import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Account,
  bearer,
  createTestApp,
  registerUser,
  resetRateLimits,
  type TestApp,
} from './support/app';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetRateLimits(t.redis);
});

let tagCounter = 0;
/** A tag name unique to this run, so lists filtered by it hold only this test's posts. */
function uniqueTag(): string {
  tagCounter += 1;
  return `t${Date.now().toString(36)}${tagCounter}`;
}

async function createPost(
  author: Account,
  overrides: Partial<{ type: string; title: string; body: string; tags: string[] }> = {},
): Promise<PostDetail> {
  const res = await t.http
    .post('/api/v1/posts')
    .set(bearer(author))
    .send({
      type: 'question',
      title: 'Prisma дээр migration яаж хийх вэ?',
      body: 'Тайлбар **тод**',
      ...overrides,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as PostDetail;
}

async function answer(author: Account, postId: string, body = 'Ингэж хийнэ') {
  const res = await t.http
    .post(`/api/v1/posts/${postId}/answers`)
    .set(bearer(author))
    .send({ body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
}

describe('publishing', () => {
  it('needs a signed-in member with a verified email', async () => {
    const anonymous = await t.http
      .post('/api/v1/posts')
      .send({ type: 'blog', title: 'Гарчиг', body: 'x' });
    expect(anonymous.status).toBe(401);
    const unverified = await registerUser(t, { verify: false });
    const res = await t.http
      .post('/api/v1/posts')
      .set(bearer(unverified))
      .send({ type: 'blog', title: 'Гарчиг', body: 'x' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('stores the post with clean tags and a plain-text excerpt, readable by anyone', async () => {
    const author = await registerUser(t);
    const tag = uniqueTag();
    const post = await createPost(author, {
      type: 'blog',
      title: '  Redis кэш  ',
      body: '# Гарчиг\n\n<script>alert(1)</script> **Redis**',
      tags: [` ${tag.toUpperCase()} `, `#${tag}`, 'node.js'],
    });
    expect(post.title).toBe('Redis кэш');
    expect(post.tags.map((x) => x.name).sort()).toEqual([tag, 'node.js'].sort());
    expect(post.excerpt).toBe('Гарчиг alert(1) Redis');
    expect(post.viewerIsAuthor).toBe(true);

    const visitor = await t.http.get(`/api/v1/posts/${post.id}`).expect(200);
    // The API returns the Markdown as written; the web renders it without raw HTML (e2e test).
    expect(visitor.body.body).toContain('<script>');
    expect(visitor.body.viewerIsAuthor).toBe(false);
    expect(visitor.body).not.toHaveProperty('viewerLiked');
    expect(visitor.body.author).toEqual({
      id: author.id,
      username: author.username,
      displayName: author.username,
      verifiedDeveloper: false,
    });
  });

  it('refuses bad input', async () => {
    const author = await registerUser(t);
    const cases: [Record<string, unknown>, string][] = [
      [{ type: 'question', title: 'ab', body: 'x' }, 'VALIDATION_FAILED'],
      [{ type: 'question', title: 'Гарчиг', body: '   ' }, 'VALIDATION_FAILED'],
      [{ type: 'job', title: 'Гарчиг', body: 'x' }, 'VALIDATION_FAILED'],
      [{ type: 'blog', title: 'Гарчиг', body: 'x', authorId: author.id }, 'VALIDATION_FAILED'],
      [{ type: 'blog', title: 'Гарчиг', body: 'x', tags: ['<b>'] }, 'TAG_INVALID'],
      [
        { type: 'blog', title: 'Гарчиг', body: 'x', tags: ['a', 'b', 'c', 'd', 'e', 'f'] },
        'TAG_INVALID',
      ],
    ];
    for (const [body, code] of cases) {
      const res = await t.http.post('/api/v1/posts').set(bearer(author)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.code, JSON.stringify(body)).toBe(code);
    }
  });

  it('limits a member to 10 posts an hour', async () => {
    const author = await registerUser(t);
    for (let i = 0; i < 10; i += 1) await createPost(author, { title: `Нийтлэл ${i}` });
    const res = await t.http
      .post('/api/v1/posts')
      .set(bearer(author))
      .send({ type: 'blog', title: 'Арван нэг', body: 'x' });
    expect(res.status).toBe(429);
  });
});

describe('editing and deleting', () => {
  it('lets only the author edit or delete, and hides deleted posts everywhere', async () => {
    const author = await registerUser(t);
    const other = await registerUser(t);
    const tag = uniqueTag();
    const post = await createPost(author, { tags: [tag] });

    const foreign = await t.http
      .patch(`/api/v1/posts/${post.id}`)
      .set(bearer(other))
      .send({ title: 'Хакердсан' });
    expect(foreign.status).toBe(403);
    expect(foreign.body.code).toBe('NOT_CONTENT_OWNER');
    expect((await t.http.delete(`/api/v1/posts/${post.id}`).set(bearer(other))).body.code).toBe(
      'NOT_CONTENT_OWNER',
    );
    const typeChange = await t.http
      .patch(`/api/v1/posts/${post.id}`)
      .set(bearer(author))
      .send({ type: 'blog' });
    expect(typeChange.status).toBe(400);

    const edited = await t.http
      .patch(`/api/v1/posts/${post.id}`)
      .set(bearer(author))
      .send({ title: 'Шинэ гарчиг', tags: [] })
      .expect(200);
    expect(edited.body.title).toBe('Шинэ гарчиг');
    expect(edited.body.editedAt).not.toBeNull();
    expect(edited.body.tags).toEqual([]);

    await t.http.delete(`/api/v1/posts/${post.id}`).set(bearer(author)).expect(204);
    const gone = await t.http.get(`/api/v1/posts/${post.id}`);
    expect(gone.status).toBe(404);
    expect(gone.body.code).toBe('POST_NOT_FOUND');
    const list = await t.http.get(`/api/v1/posts?author=${author.username}`).expect(200);
    expect(list.body.items).toEqual([]);
  });
});

describe('questions and answers', () => {
  it('answers only questions', async () => {
    const author = await registerUser(t);
    const blog = await createPost(author, { type: 'blog' });
    const res = await t.http
      .post(`/api/v1/posts/${blog.id}/answers`)
      .set(bearer(author))
      .send({ body: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NOT_A_QUESTION');
  });

  it('lets only the person who asked choose the accepted answer, one at a time', async () => {
    const asker = await registerUser(t, { prefix: 'asker' });
    const helper = await registerUser(t, { prefix: 'helper' });
    const stranger = await registerUser(t, { prefix: 'stranger' });
    const question = await createPost(asker);
    const first = await answer(helper, question.id, 'Эхний хариулт');
    const second = await answer(stranger, question.id, 'Хоёр дахь хариулт');

    for (const who of [helper, stranger]) {
      const res = await t.http.post(`/api/v1/answers/${first.id}/accept`).set(bearer(who));
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('NOT_QUESTION_OWNER');
    }
    expect((await t.http.post(`/api/v1/answers/${first.id}/accept`)).status).toBe(401);

    await t.http.post(`/api/v1/answers/${first.id}/accept`).set(bearer(asker)).expect(200);
    expect((await t.http.get(`/api/v1/posts/${question.id}`)).body.hasAcceptedAnswer).toBe(true);

    // Choosing another answer moves the mark: never two accepted answers.
    await t.http.post(`/api/v1/answers/${second.id}/accept`).set(bearer(asker)).expect(200);
    const accepted = await t.prisma.answer.findMany({
      where: { postId: question.id, isAccepted: true },
    });
    expect(accepted.map((a) => a.id)).toEqual([second.id]);

    const answers = await t.http.get(`/api/v1/posts/${question.id}/answers`).expect(200);
    expect(answers.body.items.map((a: { id: string }) => a.id)).toEqual([second.id, first.id]);
    expect(answers.body.items[0].isAccepted).toBe(true);

    await t.http.delete(`/api/v1/answers/${second.id}/accept`).set(bearer(asker)).expect(204);
    expect((await t.http.get(`/api/v1/posts/${question.id}`)).body.hasAcceptedAnswer).toBe(false);
  });

  it('refuses a second accepted answer even at the database level', async () => {
    const asker = await registerUser(t);
    const helper = await registerUser(t);
    const question = await createPost(asker);
    const a = await answer(helper, question.id);
    const b = await answer(helper, question.id);
    await t.prisma.answer.update({ where: { id: a.id }, data: { isAccepted: true } });
    await expect(
      t.prisma.answer.update({ where: { id: b.id }, data: { isAccepted: true } }),
    ).rejects.toThrow();
  });

  it('keeps answer counts real and lets only the author edit or delete an answer', async () => {
    const asker = await registerUser(t);
    const helper = await registerUser(t);
    const question = await createPost(asker);
    const a = await answer(helper, question.id);
    expect((await t.http.get(`/api/v1/posts/${question.id}`)).body.answerCount).toBe(1);

    expect(
      (await t.http.patch(`/api/v1/answers/${a.id}`).set(bearer(asker)).send({ body: 'x' })).body
        .code,
    ).toBe('NOT_CONTENT_OWNER');
    const edited = await t.http
      .patch(`/api/v1/answers/${a.id}`)
      .set(bearer(helper))
      .send({ body: 'Засварласан' })
      .expect(200);
    expect(edited.body.editedAt).not.toBeNull();

    await t.http.post(`/api/v1/answers/${a.id}/accept`).set(bearer(asker)).expect(200);
    await t.http.delete(`/api/v1/answers/${a.id}`).set(bearer(helper)).expect(204);
    const after = await t.http.get(`/api/v1/posts/${question.id}`).expect(200);
    expect(after.body.answerCount).toBe(0);
    expect(after.body.hasAcceptedAnswer).toBe(false);
    expect((await t.http.get(`/api/v1/posts/${question.id}/answers`)).body.items).toEqual([]);
  });

  it('pages answers with the accepted one first', async () => {
    const asker = await registerUser(t);
    const helper = await registerUser(t);
    const question = await createPost(asker);
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) ids.push((await answer(helper, question.id, `Хариулт ${i}`)).id);
    await t.http.post(`/api/v1/answers/${ids[2]}/accept`).set(bearer(asker)).expect(200);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: Response = await t.http
        .get(`/api/v1/posts/${question.id}/answers`)
        .query({ limit: 1, ...(cursor ? { cursor } : {}) })
        .expect(200);
      seen.push(...res.body.items.map((a: { id: string }) => a.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual([ids[2], ids[0], ids[1], ids[3]]);
  });
});

describe('comments and reactions', () => {
  it('comments on posts and answers with real counts; only the author deletes', async () => {
    const author = await registerUser(t);
    const other = await registerUser(t);
    const question = await createPost(author);
    const a = await answer(other, question.id);

    const c1 = await t.http
      .post(`/api/v1/posts/${question.id}/comments`)
      .set(bearer(other))
      .send({ body: '  Сайн асуулт  ' })
      .expect(201);
    expect(c1.body.body).toBe('Сайн асуулт');
    await t.http
      .post(`/api/v1/answers/${a.id}/comments`)
      .set(bearer(author))
      .send({ body: 'Баярлалаа' })
      .expect(201);
    expect(
      (
        await t.http
          .post(`/api/v1/comments/${c1.body.id}/comments`)
          .set(bearer(author))
          .send({ body: 'x' })
      ).status,
    ).toBe(404);
    expect((await t.http.get(`/api/v1/users/${question.id}/comments`)).status).toBe(404);

    expect((await t.http.get(`/api/v1/posts/${question.id}`)).body.commentCount).toBe(1);
    const list = await t.http.get(`/api/v1/posts/${question.id}/comments`).expect(200);
    expect(list.body.items).toHaveLength(1);

    expect(
      (await t.http.delete(`/api/v1/comments/${c1.body.id}`).set(bearer(author))).body.code,
    ).toBe('NOT_CONTENT_OWNER');
    await t.http.delete(`/api/v1/comments/${c1.body.id}`).set(bearer(other)).expect(204);
    expect((await t.http.get(`/api/v1/posts/${question.id}`)).body.commentCount).toBe(0);
  });

  it('counts one like per person, never on your own content', async () => {
    const author = await registerUser(t);
    const fan = await registerUser(t);
    const post = await createPost(author, { type: 'snippet' });
    const path = `/api/v1/posts/${post.id}/reactions/like`;

    const own = await t.http.put(path).set(bearer(author));
    expect(own.status).toBe(400);
    expect(own.body.code).toBe('CANNOT_REACT_TO_OWN');

    expect((await t.http.put(path).set(bearer(fan)).expect(200)).body).toEqual({
      liked: true,
      likeCount: 1,
    });
    expect((await t.http.put(path).set(bearer(fan)).expect(200)).body).toEqual({
      liked: true,
      likeCount: 1,
    });
    expect((await t.http.get(`/api/v1/posts/${post.id}`).set(bearer(fan))).body.viewerLiked).toBe(
      true,
    );
    expect((await t.http.delete(path).set(bearer(fan)).expect(200)).body).toEqual({
      liked: false,
      likeCount: 0,
    });
    expect((await t.http.delete(path).set(bearer(fan)).expect(200)).body).toEqual({
      liked: false,
      likeCount: 0,
    });
    expect(
      (await t.http.put(`/api/v1/posts/${post.id}/reactions/love`).set(bearer(fan))).status,
    ).toBe(404);
  });
});

describe('lists and the feed', () => {
  it('pages by cursor, newest first, with no repeats', async () => {
    const author = await registerUser(t);
    const tag = uniqueTag();
    const created: string[] = [];
    for (let i = 0; i < 5; i += 1)
      created.push(
        (await createPost(author, { type: 'blog', title: `Блог ${i}`, tags: [tag] })).id,
      );

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: Response = await t.http
        .get('/api/v1/posts')
        .query({ tag, limit: 2, ...(cursor ? { cursor } : {}) })
        .expect(200);
      seen.push(...res.body.items.map((p: PostSummary) => p.id));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual([...created].reverse());

    const bad = await t.http.get('/api/v1/posts').query({ cursor: 'not-a-cursor' });
    expect(bad.status).toBe(400);
  });

  it('filters by type and unanswered questions', async () => {
    const author = await registerUser(t);
    const helper = await registerUser(t);
    const tag = uniqueTag();
    const answered = await createPost(author, { tags: [tag] });
    const open = await createPost(author, { tags: [tag] });
    await createPost(author, { type: 'news', tags: [tag] });
    await answer(helper, answered.id);

    const questions = await t.http
      .get('/api/v1/posts')
      .query({ tag, type: 'question' })
      .expect(200);
    expect(questions.body.items).toHaveLength(2);
    const unanswered = await t.http
      .get('/api/v1/posts')
      .query({ tag, type: 'question', unanswered: 'true' })
      .expect(200);
    expect(unanswered.body.items.map((p: PostSummary) => p.id)).toEqual([open.id]);
  });

  it('builds the following feed from followed people, followed tags and your own posts', async () => {
    const reader = await registerUser(t, { prefix: 'reader' });
    const followed = await registerUser(t, { prefix: 'followed' });
    const tagger = await registerUser(t, { prefix: 'tagger' });
    const stranger = await registerUser(t, { prefix: 'stranger' });
    const tag = uniqueTag();

    const mine = await createPost(reader, { type: 'blog' });
    const byFollowed = await createPost(followed, { type: 'blog' });
    const byTag = await createPost(tagger, { type: 'blog', tags: [tag] });
    const unrelated = await createPost(stranger, { type: 'blog' });

    await t.http.put(`/api/v1/follows/user/${followed.id}`).set(bearer(reader)).expect(204);
    const tagView = await t.http.get(`/api/v1/tags/${tag}`).expect(200);
    expect(tagView.body).toMatchObject({ name: tag, postCount: 1 });
    await t.http.put(`/api/v1/follows/tag/${tagView.body.id}`).set(bearer(reader)).expect(204);
    expect((await t.http.get(`/api/v1/users/${reader.username}`)).body.followingCount).toBe(1);

    const feed = await t.http
      .get('/api/v1/feed')
      .query({ tab: 'following', limit: 50 })
      .set(bearer(reader))
      .expect(200);
    const ids = feed.body.items.map((p: PostSummary) => p.id);
    expect(ids).toEqual(expect.arrayContaining([mine.id, byFollowed.id, byTag.id]));
    expect(ids).not.toContain(unrelated.id);
    expect((await t.http.get('/api/v1/feed').query({ tab: 'following' })).status).toBe(401);

    const latest = await t.http.get('/api/v1/feed').query({ limit: 50 }).expect(200);
    expect(latest.body.items.map((p: PostSummary) => p.id)).toContain(unrelated.id);
  });

  it('hides the content of suspended accounts', async () => {
    const author = await registerUser(t);
    const post = await createPost(author, { type: 'blog' });
    await t.prisma.user.update({ where: { id: author.id }, data: { status: 'suspended' } });
    expect((await t.http.get(`/api/v1/posts/${post.id}`)).status).toBe(404);
    const latest = await t.http.get('/api/v1/feed').query({ limit: 50 }).expect(200);
    expect(latest.body.items.map((p: PostSummary) => p.id)).not.toContain(post.id);
  });
});

describe('tags', () => {
  it('searches by prefix, most used first, treating wildcards literally', async () => {
    const author = await registerUser(t);
    const base = uniqueTag();
    await createPost(author, { type: 'blog', tags: [`${base}a`] });
    await createPost(author, { type: 'blog', tags: [`${base}a`, `${base}b`] });
    const res = await t.http.get('/api/v1/tags').query({ q: base.toUpperCase() }).expect(200);
    expect(res.body.map((x: { name: string; postCount: number }) => [x.name, x.postCount])).toEqual(
      [
        [`${base}a`, 2],
        [`${base}b`, 1],
      ],
    );
    const wildcard = await t.http.get('/api/v1/tags').query({ q: '%' }).expect(200);
    expect(wildcard.body).toEqual([]);
    expect((await t.http.get('/api/v1/tags/no-such-tag-here')).body.code).toBe('TAG_NOT_FOUND');
  });
});
