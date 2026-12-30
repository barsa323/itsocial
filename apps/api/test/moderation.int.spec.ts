/**
 * Step 5 acceptance: a moderator can approve, reject and take down, and every action stays in
 * the audit log. Reports, moderator actions and their side effects, against real PostgreSQL,
 * Redis and SeaweedFS.
 */
import { createHash, randomUUID } from 'node:crypto';
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@itp/storage';
import { publicFileKey, quarantineKey, type ReportGroup } from '@itp/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { S3 } from '../src/infra/infra.module';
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
let s3: S3Client;
let mod: Account;
let counter = 0;
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);

beforeAll(async () => {
  t = await createTestApp();
  s3 = t.app.get<S3Client>(S3);
  mod = await moderator();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetRateLimits(t.redis);
  t.fileJobs.rescans.length = 0;
});

async function moderator(): Promise<Account> {
  const account = await registerUser(t, { prefix: 'mod' });
  await t.prisma.userRole.create({ data: { userId: account.id, role: 'moderator' } });
  await enableTwoFactor(t, account);
  return account;
}

async function createPost(author: Account, type = 'blog') {
  counter += 1;
  const res = await t.http
    .post('/api/v1/posts')
    .set(bearer(author))
    .send({ type, title: `Нийтлэл ${counter}`, body: 'Энгийн агуулга' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
}

function report(by: Account, body: Record<string, unknown>) {
  return t.http
    .post('/api/v1/reports')
    .set(bearer(by))
    .send({ reason: 'spam', ...body });
}

function act(by: Account, body: Record<string, unknown>) {
  return t.http
    .post('/api/v1/admin/moderation')
    .set(bearer(by))
    .send({ reason: 'Дүрэм зөрчсөн', ...body });
}

async function audit(targetId: string) {
  return t.prisma.auditLog.findMany({ where: { targetId }, orderBy: { createdAt: 'asc' } });
}

async function notifications(user: Account) {
  return t.prisma.notification.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: 'asc' },
  });
}

/** A published app with one clean, public file, as the worker leaves it. */
async function publishedApp(owner: Account) {
  counter += 1;
  const app = await t.prisma.app.create({
    data: {
      ownerId: owner.id,
      slug: `mod-app-${Date.now().toString(36)}-${counter}`,
      name: `Хэрэгсэл ${counter}`,
      summary: 'Модерацийн тестийн программ',
      category: 'utilities',
      status: 'published',
      publishedAt: new Date(),
    },
  });
  const version = await t.prisma.appVersion.create({
    data: {
      appId: app.id,
      version: '1.0.0',
      scanStatus: 'published',
      submittedAt: new Date(),
      publishedAt: new Date(),
    },
  });
  const fileId = randomUUID();
  const key = publicFileKey(fileId);
  await s3.send(new PutObjectCommand({ Bucket: t.env.S3_BUCKET_PUBLIC, Key: key, Body: ZIP }));
  await t.prisma.appFile.create({
    data: {
      id: fileId,
      versionId: version.id,
      storageKey: quarantineKey(version.id, fileId),
      publicKey: key,
      fileName: 'tool.zip',
      fileType: 'zip',
      size: BigInt(ZIP.length),
      sha256: createHash('sha256').update(ZIP).digest('hex'),
      platform: 'windows',
      scanStatus: 'clean',
      scannedAt: new Date(),
    },
  });
  return { app, versionId: version.id, fileId, key };
}

async function openGroups(): Promise<ReportGroup[]> {
  const res = await t.http.get('/api/v1/admin/reports?status=open').set(bearer(mod)).expect(200);
  return res.body.items as ReportGroup[];
}

describe('reports (members)', () => {
  it('reports a visible post once; the report alone changes nothing', async () => {
    const author = await registerUser(t);
    const reporter = await registerUser(t);
    const post = await createPost(author);

    const res = await report(reporter, {
      targetType: 'post',
      targetId: post.id,
      details: ' Зар сурталчилгаа ',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.status).toBe('open');
    const stored = await t.prisma.report.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(stored).toMatchObject({ details: 'Зар сурталчилгаа', status: 'open' });

    const again = await report(reporter, { targetType: 'post', targetId: post.id });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('REPORT_ALREADY_OPEN');
    await t.http.get(`/api/v1/posts/${post.id}`).expect(200);
  });

  it('refuses own content, unknown or hidden things, and unverified accounts', async () => {
    const author = await registerUser(t);
    const post = await createPost(author);
    const own = await report(author, { targetType: 'post', targetId: post.id });
    expect(own.status).toBe(403);
    expect(own.body.code).toBe('CANNOT_REPORT_OWN');

    const reporter = await registerUser(t);
    const missing = await report(reporter, { targetType: 'answer', targetId: randomUUID() });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('REPORT_TARGET_NOT_FOUND');

    await act(mod, { action: 'hide', targetType: 'post', targetId: post.id }).expect(200);
    const hidden = await report(reporter, { targetType: 'post', targetId: post.id });
    expect(hidden.body.code).toBe('REPORT_TARGET_NOT_FOUND');

    const unverified = await registerUser(t, { verify: false });
    const refused = await report(unverified, { targetType: 'user', targetId: author.id });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('validates the reason and the length of the details', async () => {
    const reporter = await registerUser(t);
    const author = await registerUser(t);
    const bad = await report(reporter, {
      targetType: 'user',
      targetId: author.id,
      reason: 'boring',
    });
    expect(bad.status).toBe(400);
    const long = await report(reporter, {
      targetType: 'user',
      targetId: author.id,
      details: 'x'.repeat(1001),
    });
    expect(long.status).toBe(400);
  });
});

describe('moderator panel access', () => {
  it('needs the moderator role and a two-factor session, checked by the API', async () => {
    const member = await registerUser(t);
    const res = await t.http.get('/api/v1/admin/reports').set(bearer(member));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');

    const noMfa = await registerUser(t, { prefix: 'mod' });
    await t.prisma.userRole.create({ data: { userId: noMfa.id, role: 'moderator' } });
    const setup = await t.http.post('/api/v1/admin/moderation').set(bearer(noMfa)).send({});
    expect(setup.status).toBe(403);
    expect(setup.body.code).toBe('TWO_FACTOR_SETUP_REQUIRED');

    await t.http.get('/api/v1/admin/reports').expect(401);
  });
});

describe('content moderation', () => {
  it('groups reports, hides and restores a post, closes the reports and logs everything', async () => {
    const author = await registerUser(t);
    const first = await registerUser(t);
    const second = await registerUser(t);
    const post = await createPost(author);
    const r1 = await report(first, { targetType: 'post', targetId: post.id, reason: 'abuse' });
    await report(second, { targetType: 'post', targetId: post.id });

    const group = (await openGroups()).find((g) => g.target.id === post.id)!;
    expect(group.target).toMatchObject({
      type: 'post',
      exists: true,
      status: 'published',
      owner: { id: author.id },
      ownerIsStaff: false,
      href: `/posts/${post.id}`,
    });
    expect(group.reports.map((r) => r.reporter.id).sort()).toEqual([first.id, second.id].sort());

    await act(mod, { action: 'hide', targetType: 'post', targetId: post.id }).expect(200);
    await t.http.get(`/api/v1/posts/${post.id}`).expect(404);
    const twice = await act(mod, { action: 'hide', targetType: 'post', targetId: post.id });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('NOTHING_TO_CHANGE');

    const closed = await t.http
      .patch(`/api/v1/admin/reports/${r1.body.id}`)
      .set(bearer(mod))
      .send({ status: 'resolved', reason: 'Доромжилсон агуулга тул нуусан' });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toEqual({ closed: 2 });
    const again = await t.http
      .patch(`/api/v1/admin/reports/${r1.body.id}`)
      .set(bearer(mod))
      .send({ status: 'dismissed', reason: 'Дахин' });
    expect(again.body.code).toBe('REPORT_ALREADY_CLOSED');
    expect((await openGroups()).some((g) => g.target.id === post.id)).toBe(false);

    const closedList = await t.http
      .get('/api/v1/admin/reports?status=closed')
      .set(bearer(mod))
      .expect(200);
    const closedGroup = (closedList.body.items as ReportGroup[]).find(
      (g) => g.target.id === post.id,
    )!;
    expect(closedGroup.target.status).toBe('removed');
    expect(closedGroup.reports[0]).toMatchObject({
      status: 'resolved',
      resolvedBy: { id: mod.id },
      resolution: 'Доромжилсон агуулга тул нуусан',
    });

    // Reporters learn the outcome, never the moderator's note.
    for (const reporter of [first, second]) {
      const notes = await notifications(reporter);
      expect(notes.map((n) => n.kind)).toEqual(['report_resolved']);
      expect(notes[0]!.data).toEqual({ outcome: 'resolved', title: expect.any(String) });
    }
    // The author is told what was hidden and why.
    const authorNotes = await notifications(author);
    expect(authorNotes.at(-1)).toMatchObject({
      kind: 'content_removed',
      actorId: null,
      data: { contentType: 'post', reason: 'Дүрэм зөрчсөн' },
    });

    await act(mod, { action: 'restore', targetType: 'post', targetId: post.id }).expect(200);
    await t.http.get(`/api/v1/posts/${post.id}`).expect(200);

    expect((await audit(post.id)).map((a) => [a.action, a.actorId, a.reason])).toEqual([
      ['moderation.hide', mod.id, 'Дүрэм зөрчсөн'],
      ['report.resolved', mod.id, 'Доромжилсон агуулга тул нуусан'],
      ['moderation.restore', mod.id, 'Дүрэм зөрчсөн'],
    ]);
  });

  it('keeps answer and comment counters true when hiding and restoring', async () => {
    const asker = await registerUser(t);
    const helper = await registerUser(t);
    const question = await createPost(asker, 'question');
    const answer = await t.http
      .post(`/api/v1/posts/${question.id}/answers`)
      .set(bearer(helper))
      .send({ body: 'Ингэж шийднэ' })
      .expect(201);
    const comment = await t.http
      .post(`/api/v1/answers/${answer.body.id}/comments`)
      .set(bearer(asker))
      .send({ body: 'Баярлалаа' })
      .expect(201);

    const counts = async () => {
      const post = await t.prisma.post.findUniqueOrThrow({ where: { id: question.id } });
      const a = await t.prisma.answer.findUniqueOrThrow({ where: { id: answer.body.id } });
      return [post.answerCount, a.commentCount];
    };
    expect(await counts()).toEqual([1, 1]);
    await act(mod, { action: 'hide', targetType: 'comment', targetId: comment.body.id }).expect(
      200,
    );
    expect(await counts()).toEqual([1, 0]);
    await act(mod, { action: 'hide', targetType: 'answer', targetId: answer.body.id }).expect(200);
    expect(await counts()).toEqual([0, 0]);
    const list = await t.http.get(`/api/v1/posts/${question.id}/answers`).expect(200);
    expect(list.body.items).toEqual([]);

    await act(mod, { action: 'restore', targetType: 'answer', targetId: answer.body.id }).expect(
      200,
    );
    await act(mod, { action: 'restore', targetType: 'comment', targetId: comment.body.id }).expect(
      200,
    );
    expect(await counts()).toEqual([1, 1]);
  });

  it('never restores what its author deleted, and refuses wrong targets and blank reasons', async () => {
    const author = await registerUser(t);
    const post = await createPost(author);
    await t.http.delete(`/api/v1/posts/${post.id}`).set(bearer(author)).expect(204);
    const restore = await act(mod, { action: 'restore', targetType: 'post', targetId: post.id });
    expect(restore.body.code).toBe('NOTHING_TO_CHANGE');

    const wrong = await act(mod, { action: 'hide', targetType: 'app', targetId: post.id });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('ACTION_NOT_ALLOWED');
    const blank = await act(mod, {
      action: 'hide',
      targetType: 'post',
      targetId: post.id,
      reason: '   ',
    });
    expect(blank.status).toBe(400);
    expect(blank.body.code).toBe('VALIDATION_FAILED');
    const missing = await act(mod, { action: 'hide', targetType: 'post', targetId: randomUUID() });
    expect(missing.status).toBe(404);
    expect(await audit(post.id)).toEqual([]);
  });

  it('does not let a moderator moderate their own content', async () => {
    const post = await createPost(mod);
    const res = await act(mod, { action: 'hide', targetType: 'post', targetId: post.id });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CANNOT_MODERATE_OWN');
  });
});

describe('app moderation after publishing', () => {
  it('suspends downloads, rescans, refuses to dismiss while suspended, then resumes', async () => {
    const owner = await registerUser(t);
    const member = await registerUser(t);
    const { app, versionId, fileId } = await publishedApp(owner);
    const r = await report(member, { targetType: 'app', targetId: app.id, reason: 'malware' });
    expect(r.status).toBe(201);
    // Approval item 7: one report never suspends downloads by itself.
    await t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member)).expect(200);

    await act(mod, {
      action: 'suspend_downloads',
      targetType: 'app_version',
      targetId: versionId,
    }).expect(200);
    const blocked = await t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member));
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('DOWNLOAD_UNAVAILABLE');

    await act(mod, { action: 'rescan', targetType: 'app_version', targetId: versionId }).expect(
      200,
    );
    expect(t.fileJobs.rescans).toEqual([{ versionId }]);
    const group = (await openGroups()).find((g) => g.target.id === app.id)!;
    expect(group.target.versions![0]!.files[0]).toMatchObject({
      downloadsSuspended: true,
      rescanResult: 'pending',
    });
    // The owner sees the suspension, but rescan results are for moderators only.
    const ownerView = await t.http.get(`/api/v1/apps/${app.slug}`).set(bearer(owner)).expect(200);
    expect(ownerView.body.versions[0].files[0]).toMatchObject({
      downloadsSuspended: true,
      rescanResult: null,
    });

    const dismiss = await t.http
      .patch(`/api/v1/admin/reports/${r.body.id}`)
      .set(bearer(mod))
      .send({ status: 'dismissed', reason: 'Вирус илрээгүй' });
    expect(dismiss.status).toBe(409);
    expect(dismiss.body.code).toBe('DOWNLOADS_STILL_SUSPENDED');

    await act(mod, {
      action: 'resume_downloads',
      targetType: 'app_version',
      targetId: versionId,
    }).expect(200);
    await t.http
      .patch(`/api/v1/admin/reports/${r.body.id}`)
      .set(bearer(mod))
      .send({ status: 'dismissed', reason: 'Вирус илрээгүй' })
      .expect(200);
    await t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member)).expect(200);

    expect((await notifications(owner)).map((n) => n.kind)).toEqual([
      'downloads_suspended',
      'downloads_resumed',
    ]);
    expect((await notifications(member)).at(-1)!.data).toMatchObject({ outcome: 'dismissed' });
    expect((await audit(versionId)).map((a) => a.action)).toEqual([
      'moderation.suspend_downloads',
      'moderation.rescan',
      'moderation.resume_downloads',
    ]);
    expect((await audit(app.id)).map((a) => a.action)).toEqual(['report.dismissed']);
  });

  it('takes a version down for good and deletes its public copy', async () => {
    const owner = await registerUser(t);
    const member = await registerUser(t);
    const { versionId, fileId, key } = await publishedApp(owner);

    await act(mod, { action: 'take_down', targetType: 'app_version', targetId: versionId }).expect(
      200,
    );
    const version = await t.prisma.appVersion.findUniqueOrThrow({ where: { id: versionId } });
    expect(version.scanStatus).toBe('taken_down');
    const file = await t.prisma.appFile.findUniqueOrThrow({ where: { id: fileId } });
    expect(file.publicKey).toBeNull();
    await expect(
      s3.send(new HeadObjectCommand({ Bucket: t.env.S3_BUCKET_PUBLIC, Key: key })),
    ).rejects.toMatchObject({ name: 'NotFound' });
    const download = await t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member));
    expect(download.status).toBe(404);

    const again = await act(mod, {
      action: 'take_down',
      targetType: 'app_version',
      targetId: versionId,
    });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ACTION_NOT_ALLOWED');
    expect((await notifications(owner)).map((n) => n.kind)).toEqual(['version_taken_down']);
    expect((await audit(versionId)).map((a) => a.action)).toEqual(['moderation.take_down']);
  });

  it('removes an app from public view and restores it', async () => {
    const owner = await registerUser(t);
    const { app } = await publishedApp(owner);
    await act(mod, { action: 'remove_app', targetType: 'app', targetId: app.id }).expect(200);
    await t.http.get(`/api/v1/apps/${app.slug}`).expect(404);
    await t.http.get(`/api/v1/apps/${app.slug}`).set(bearer(owner)).expect(404);
    const seen = await t.http.get(`/api/v1/apps/${app.slug}`).set(bearer(mod)).expect(200);
    expect(seen.body.status).toBe('removed');

    await act(mod, { action: 'restore_app', targetType: 'app', targetId: app.id }).expect(200);
    const back = await t.http.get(`/api/v1/apps/${app.slug}`).expect(200);
    expect(back.body.status).toBe('published');
    expect((await notifications(owner)).map((n) => n.kind)).toEqual([
      'app_removed',
      'app_restored',
    ]);
  });

  it('refuses download actions on versions that are not published', async () => {
    const owner = await registerUser(t);
    const app = await t.prisma.app.create({
      data: {
        ownerId: owner.id,
        slug: `draft-${Date.now().toString(36)}`,
        name: 'Ноорог',
        summary: 'Нийтлэгдээгүй программ байна',
        category: 'utilities',
      },
    });
    const version = await t.prisma.appVersion.create({ data: { appId: app.id, version: '0.1.0' } });
    const res = await act(mod, {
      action: 'suspend_downloads',
      targetType: 'app_version',
      targetId: version.id,
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ACTION_NOT_ALLOWED');
  });
});

describe('account moderation', () => {
  it('suspends an account at once, hides its content, and lets it back', async () => {
    const user = await registerUser(t);
    const post = await createPost(user);
    await act(mod, { action: 'suspend_user', targetType: 'user', targetId: user.id }).expect(200);

    await t.http.get('/api/v1/me').set(bearer(user)).expect(401);
    const login = await t.http
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: user.password });
    expect(login.body.code).toBe('ACCOUNT_SUSPENDED');
    await t.http.get(`/api/v1/posts/${post.id}`).expect(404);

    await act(mod, { action: 'unsuspend_user', targetType: 'user', targetId: user.id }).expect(200);
    await resetRateLimits(t.redis);
    await t.http
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(200);
    await t.http.get(`/api/v1/posts/${post.id}`).expect(200);
    expect((await audit(user.id)).map((a) => a.action)).toEqual([
      'moderation.suspend_user',
      'moderation.unsuspend_user',
    ]);
  });

  it('never suspends staff or oneself', async () => {
    const other = await moderator();
    const staff = await act(mod, {
      action: 'suspend_user',
      targetType: 'user',
      targetId: other.id,
    });
    expect(staff.status).toBe(403);
    expect(staff.body.code).toBe('CANNOT_MODERATE_STAFF');
    const self = await act(mod, { action: 'suspend_user', targetType: 'user', targetId: mod.id });
    expect(self.status).toBe(403);
    expect(self.body.code).toBe('CANNOT_MODERATE_OWN');
  });
});

describe('review decisions stay in the audit log', () => {
  it('logs approve and reject next to the moderation actions', async () => {
    const owner = await registerUser(t);
    const app = await t.prisma.app.create({
      data: {
        ownerId: owner.id,
        slug: `review-${Date.now().toString(36)}`,
        name: 'Шалгах',
        summary: 'Шалгалтын дараалалд байгаа программ',
        category: 'utilities',
      },
    });
    const ids: string[] = [];
    for (const v of ['1.0.0', '1.0.1']) {
      const version = await t.prisma.appVersion.create({
        data: { appId: app.id, version: v, scanStatus: 'in_review', submittedAt: new Date() },
      });
      ids.push(version.id);
      if (v === '1.0.0') {
        await t.http
          .post(`/api/v1/admin/versions/${version.id}/decision`)
          .set(bearer(mod))
          .send({ decision: 'reject', reason: 'Тайлбар дутуу' })
          .expect(200);
      }
    }
    await t.http
      .post(`/api/v1/admin/versions/${ids[1]}/decision`)
      .set(bearer(mod))
      .send({ decision: 'approve' })
      .expect(200);

    const logs = await t.http.get('/api/v1/admin/audit-logs?limit=50').set(bearer(mod)).expect(200);
    const actions = (logs.body.items as { action: string; targetId: string }[])
      .filter((l) => ids.includes(l.targetId))
      .map((l) => l.action);
    expect(actions).toEqual(['app_version.approve', 'app_version.reject']);

    const one = await t.http
      .get(`/api/v1/admin/audit-logs?targetId=${ids[0]}`)
      .set(bearer(mod))
      .expect(200);
    expect(one.body.items).toHaveLength(1);
    expect(one.body.items[0]).toMatchObject({
      actor: { id: mod.id, username: mod.username },
      reason: 'Тайлбар дутуу',
    });
    // There is no API to change or delete an entry.
    await t.http
      .delete(`/api/v1/admin/audit-logs/${one.body.items[0].id}`)
      .set(bearer(mod))
      .expect(404);
    await t.http
      .patch(`/api/v1/admin/audit-logs/${one.body.items[0].id}`)
      .set(bearer(mod))
      .expect(404);
  });
});

describe('admin user list', () => {
  it('finds people by part of the name and never shows emails', async () => {
    const user = await registerUser(t, { prefix: 'findme' });
    const res = await t.http
      .get(`/api/v1/admin/users?q=${user.username.slice(0, 10)}`)
      .set(bearer(mod))
      .expect(200);
    const found = (res.body as { id: string }[]).find((u) => u.id === user.id);
    expect(found).toMatchObject({ username: user.username, status: 'active', isStaff: false });
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });
});
