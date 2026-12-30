/** In-site notifications: what creates them, and GET / PATCH /notifications. */
import type { NotificationPage } from '@itp/types';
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

async function inbox(user: Account, query = ''): Promise<NotificationPage> {
  const res = await t.http.get(`/api/v1/notifications${query}`).set(bearer(user));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as NotificationPage;
}

async function question(by: Account) {
  const res = await t.http
    .post('/api/v1/posts')
    .set(bearer(by))
    .send({ type: 'question', title: 'Docker яаж суулгах вэ?', body: 'Тусална уу' })
    .expect(201);
  return res.body as { id: string };
}

describe('notifications', () => {
  it('tells the asker about answers and comments, and the helper about acceptance', async () => {
    const asker = await registerUser(t);
    const helper = await registerUser(t);
    const q = await question(asker);
    // Answering one's own question notifies nobody.
    await t.http
      .post(`/api/v1/posts/${q.id}/answers`)
      .set(bearer(asker))
      .send({ body: 'Өөрөө олсон' })
      .expect(201);
    expect((await inbox(asker)).items).toEqual([]);

    const answer = await t.http
      .post(`/api/v1/posts/${q.id}/answers`)
      .set(bearer(helper))
      .send({ body: 'apt install docker.io' })
      .expect(201);
    await t.http
      .post(`/api/v1/answers/${answer.body.id}/comments`)
      .set(bearer(asker))
      .send({ body: 'Баярлалаа' })
      .expect(201);
    await t.http.post(`/api/v1/answers/${answer.body.id}/accept`).set(bearer(asker)).expect(200);
    await t.http.post(`/api/v1/answers/${answer.body.id}/accept`).set(bearer(asker)).expect(200);

    const mine = await inbox(asker);
    expect(mine.unreadCount).toBe(1);
    expect(mine.items[0]).toMatchObject({
      kind: 'answer_created',
      actor: { id: helper.id },
      data: { title: 'Docker яаж суулгах вэ?', postId: q.id, question: true },
      href: `/questions/${q.id}`,
      read: false,
    });

    const theirs = await inbox(helper);
    // Accepting twice is one notification; newest first.
    expect(theirs.items.map((n) => n.kind)).toEqual(['answer_accepted', 'comment_created']);
    expect(theirs.items.every((n) => n.actor?.id === asker.id)).toBe(true);
  });

  it('tells people about new followers once, however often someone re-follows', async () => {
    const star = await registerUser(t);
    const fan = await registerUser(t);
    for (let i = 0; i < 3; i += 1) {
      await t.http.put(`/api/v1/follows/user/${star.id}`).set(bearer(fan)).expect(204);
      await t.http.delete(`/api/v1/follows/user/${star.id}`).set(bearer(fan)).expect(204);
    }
    const page = await inbox(star);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      kind: 'user_followed',
      href: `/u/${fan.username}`,
    });
  });

  it('marks chosen or all notifications as read, only the caller’s own', async () => {
    const a = await registerUser(t);
    const b = await registerUser(t);
    const c = await registerUser(t);
    await t.http.put(`/api/v1/follows/user/${a.id}`).set(bearer(b)).expect(204);
    await t.http.put(`/api/v1/follows/user/${a.id}`).set(bearer(c)).expect(204);
    await t.http.put(`/api/v1/follows/user/${b.id}`).set(bearer(c)).expect(204);
    const page = await inbox(a);
    expect(page.unreadCount).toBe(2);

    const bNote = (await inbox(b)).items[0]!;
    // Someone else's id is ignored, not an error that would reveal it exists.
    const res = await t.http
      .patch('/api/v1/notifications')
      .set(bearer(a))
      .send({ ids: [page.items[0]!.id, bNote.id] })
      .expect(200);
    expect(res.body).toEqual({ unreadCount: 1 });
    expect((await inbox(b)).unreadCount).toBe(1);
    expect((await inbox(a, '?unread=true')).items).toHaveLength(1);

    await t.http.patch('/api/v1/notifications').set(bearer(a)).send({ all: true }).expect(200);
    expect((await inbox(a)).unreadCount).toBe(0);
    await t.http
      .patch('/api/v1/notifications')
      .set(bearer(a))
      .send({ ids: ['not-a-uuid'] })
      .expect(400);
  });

  it('pages newest first and needs a verified account', async () => {
    const a = await registerUser(t);
    for (let i = 0; i < 3; i += 1) {
      const fan = await registerUser(t);
      await t.http.put(`/api/v1/follows/user/${a.id}`).set(bearer(fan)).expect(204);
    }
    const first = await inbox(a, '?limit=2');
    expect(first.items).toHaveLength(2);
    const second = await inbox(a, `?limit=2&cursor=${first.nextCursor}`);
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(Date.parse(first.items[1]!.createdAt)).toBeGreaterThanOrEqual(
      Date.parse(second.items[0]!.createdAt),
    );

    const unverified = await registerUser(t, { verify: false });
    await t.http.get('/api/v1/notifications').set(bearer(unverified)).expect(403);
    await t.http.get('/api/v1/notifications').expect(401);
  });
});
