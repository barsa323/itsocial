/**
 * Apps, versions, uploads, downloads and the review queue, against real PostgreSQL, Redis and
 * SeaweedFS. The worker's part (scan, copy to the public bucket) is played by the test through
 * the database and S3, since the worker's own integration tests run it against real ClamAV.
 */
import { createHash } from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { type S3Client, statObject } from '@itp/storage';
import { publicFileKey, quarantineKey, type UploadTarget } from '@itp/types';
import type { Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { S3 } from '../src/infra/infra.module';
import { cleanFileName, detectFileType } from '../src/apps/versions.service';
import {
  type Account,
  bearer,
  createTestApp,
  enableTwoFactor,
  makeDeveloper,
  registerUser,
  resetRateLimits,
  type TestApp,
} from './support/app';

let t: TestApp;
let s3: S3Client;
let counter = 0;

beforeAll(async () => {
  t = await createTestApp();
  s3 = t.app.get<S3Client>(S3);
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetRateLimits(t.redis);
  t.fileJobs.scans.length = 0;
  t.fileJobs.publishes.length = 0;
});

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);

function slug(): string {
  counter += 1;
  return `tool-${Date.now().toString(36)}-${counter}`;
}

async function developer(prefix = 'dev'): Promise<Account> {
  const account = await registerUser(t, { prefix });
  await makeDeveloper(t, account);
  return account;
}

async function moderator(): Promise<Account> {
  const account = await registerUser(t, { prefix: 'mod' });
  await t.prisma.userRole.create({ data: { userId: account.id, role: 'moderator' } });
  await enableTwoFactor(t, account);
  return account;
}

async function createApp(owner: Account, overrides: Record<string, unknown> = {}) {
  const res = await t.http
    .post('/api/v1/apps')
    .set(bearer(owner))
    .send({
      name: 'Хэрэгсэл',
      slug: slug(),
      summary: 'Өдөр тутмын ажлыг хялбарчлах хэрэгсэл',
      category: 'developer-tools',
      ...overrides,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; slug: string };
}

async function createVersion(owner: Account, appId: string, version = '1.0.0') {
  const res = await t.http
    .post(`/api/v1/apps/${appId}/versions`)
    .set(bearer(owner))
    .send({ version, changelog: 'Анхны хувилбар' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
}

async function uploadTarget(owner: Account, versionId: string, body: Record<string, unknown>) {
  return t.http.post(`/api/v1/versions/${versionId}/upload-url`).set(bearer(owner)).send(body);
}

async function upload(target: UploadTarget, data: Buffer) {
  return fetch(target.uploadUrl, { method: 'PUT', headers: target.headers, body: data });
}

/** Developer creates an app and a version, uploads a file and submits it. */
async function submitted(owner: Account, data = ZIP, fileName = 'tool.zip') {
  const app = await createApp(owner);
  const version = await createVersion(owner, app.id);
  const target = await uploadTarget(owner, version.id, {
    platform: 'windows',
    fileName,
    size: data.length,
  });
  expect(target.status, JSON.stringify(target.body)).toBe(200);
  expect((await upload(target.body as UploadTarget, data)).status).toBe(200);
  await t.http.post(`/api/v1/versions/${version.id}/submit`).set(bearer(owner)).expect(200);
  return { app, versionId: version.id, fileId: (target.body as UploadTarget).fileId };
}

/** What the worker does after a clean scan. */
async function simulateCleanScan(versionId: string, data = ZIP) {
  await t.prisma.appFile.updateMany({
    where: { versionId },
    data: { scanStatus: 'clean', sha256: sha256(data), scannedAt: new Date() },
  });
  await t.prisma.appVersion.update({ where: { id: versionId }, data: { scanStatus: 'in_review' } });
}

/** What the worker does after an approval: copy to the public bucket and publish. */
async function simulatePublish(appId: string, versionId: string, data = ZIP) {
  for (const file of await t.prisma.appFile.findMany({ where: { versionId } })) {
    const key = publicFileKey(file.id);
    await s3.send(new PutObjectCommand({ Bucket: t.env.S3_BUCKET_PUBLIC, Key: key, Body: data }));
    await t.prisma.appFile.update({ where: { id: file.id }, data: { publicKey: key } });
  }
  await t.prisma.appVersion.update({
    where: { id: versionId },
    data: { scanStatus: 'published', publishedAt: new Date() },
  });
  await t.prisma.app.update({
    where: { id: appId },
    data: { status: 'published', publishedAt: new Date() },
  });
}

describe('file names', () => {
  it('detects the type from the allowed list, without case, longest match first', () => {
    const allowed = ['zip', 'exe', 'AppImage', 'tar.gz', 'gz'];
    expect(detectFileType('Setup.EXE', allowed)).toBe('exe');
    expect(detectFileType('tool-x86_64.appimage', allowed)).toBe('AppImage');
    expect(detectFileType('src.tar.gz', allowed)).toBe('tar.gz');
    expect(detectFileType('readme.txt', allowed)).toBeNull();
    expect(detectFileType('tool.exe.txt', allowed)).toBeNull();
  });

  it('keeps only a safe last path segment', () => {
    expect(cleanFileName('../../etc/passwd.zip')).toBe('passwd.zip');
    expect(cleanFileName('C:\\Users\\a\\tool.exe')).toBe('tool.exe');
    expect(cleanFileName('a"b<c>\u0000d.zip')).toBe('abcd.zip');
    expect(cleanFileName('Програм 1.0.zip')).toBe('Програм 1.0.zip');
  });
});

describe('apps', () => {
  it('lets only developers create apps, and checks the slug', async () => {
    const member = await registerUser(t, { prefix: 'mem' });
    const refused = await t.http
      .post('/api/v1/apps')
      .set(bearer(member))
      .send({ name: 'Апп', slug: slug(), summary: 'Арван тэмдэгтээс урт', category: 'games' });
    expect(refused.status).toBe(403);

    const dev = await developer();
    const app = await createApp(dev);
    const taken = await t.http
      .post('/api/v1/apps')
      .set(bearer(dev))
      .send({ name: 'Апп', slug: app.slug, summary: 'Арван тэмдэгтээс урт', category: 'games' });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('SLUG_TAKEN');

    const reserved = await t.http
      .post('/api/v1/apps')
      .set(bearer(dev))
      .send({ name: 'Апп', slug: 'admin', summary: 'Арван тэмдэгтээс урт', category: 'games' });
    expect(reserved.body.code).toBe('SLUG_RESERVED');

    for (const bad of ['A-Tool', 'ab', '-tool', 'tool_x', 'хэрэгсэл']) {
      const res = await t.http
        .post('/api/v1/apps')
        .set(bearer(dev))
        .send({ name: 'Апп', slug: bad, summary: 'Арван тэмдэгтээс урт', category: 'games' });
      expect(res.status, bad).toBe(400);
    }
  });

  it('hides a draft app from everyone but its owner and moderators', async () => {
    const dev = await developer();
    const other = await registerUser(t, { prefix: 'oth' });
    const mod = await moderator();
    const app = await createApp(dev);

    await t.http.get(`/api/v1/apps/${app.slug}`).expect(404);
    await t.http.get(`/api/v1/apps/${app.slug}`).set(bearer(other)).expect(404);
    const own = await t.http.get(`/api/v1/apps/${app.slug}`).set(bearer(dev)).expect(200);
    expect(own.body).toMatchObject({ status: 'draft', viewerIsOwner: true, versions: [] });
    await t.http.get(`/api/v1/apps/${app.slug}`).set(bearer(mod)).expect(200);

    const list = await t.http.get('/api/v1/apps').expect(200);
    expect(list.body.items.map((a: { slug: string }) => a.slug)).not.toContain(app.slug);
    const mine = await t.http.get('/api/v1/me/apps').set(bearer(dev)).expect(200);
    expect(mine.body.map((a: { slug: string }) => a.slug)).toContain(app.slug);
  });

  it('lets only the owner edit an app, and never its slug', async () => {
    const dev = await developer();
    const other = await developer('oth');
    const app = await createApp(dev);

    const foreign = await t.http
      .patch(`/api/v1/apps/${app.slug}`)
      .set(bearer(other))
      .send({ name: 'Миний болсон' });
    expect(foreign.status).toBe(403);
    expect(foreign.body.code).toBe('NOT_APP_OWNER');

    const slugChange = await t.http
      .patch(`/api/v1/apps/${app.slug}`)
      .set(bearer(dev))
      .send({ slug: 'new-slug' });
    expect(slugChange.status).toBe(400);

    const ok = await t.http
      .patch(`/api/v1/apps/${app.slug}`)
      .set(bearer(dev))
      .send({ name: 'Шинэ нэр', description: '# Тайлбар' })
      .expect(200);
    expect(ok.body).toMatchObject({ name: 'Шинэ нэр', description: '# Тайлбар', slug: app.slug });
  });
});

describe('versions and uploads', () => {
  it('allows one unfinished version at a time and never reuses a number', async () => {
    const dev = await developer();
    const app = await createApp(dev);
    const version = await createVersion(dev, app.id);

    const second = await t.http
      .post(`/api/v1/apps/${app.id}/versions`)
      .set(bearer(dev))
      .send({ version: '1.0.1' });
    expect(second.body.code).toBe('VERSION_IN_PROGRESS');

    await t.prisma.appVersion.update({
      where: { id: version.id },
      data: { scanStatus: 'rejected', rejectCode: 'virus_found' },
    });
    const reused = await t.http
      .post(`/api/v1/apps/${app.id}/versions`)
      .set(bearer(dev))
      .send({ version: '1.0.0' });
    expect(reused.body.code).toBe('VERSION_EXISTS');
    await createVersion(dev, app.id, '1.0.1');

    const other = await developer('oth');
    const foreign = await t.http
      .post(`/api/v1/apps/${app.id}/versions`)
      .set(bearer(other))
      .send({ version: '9.0.0' });
    expect(foreign.body.code).toBe('NOT_APP_OWNER');
  });

  it('checks type, size and owner before signing an upload link', async () => {
    const dev = await developer();
    const app = await createApp(dev);
    const version = await createVersion(dev, app.id);

    const type = await uploadTarget(dev, version.id, {
      platform: 'windows',
      fileName: 'notes.txt',
      size: 10,
    });
    expect(type.status).toBe(400);
    expect(type.body.code).toBe('FILE_TYPE_NOT_ALLOWED');

    const big = await uploadTarget(dev, version.id, {
      platform: 'windows',
      fileName: 'tool.exe',
      size: t.env.MAX_UPLOAD_BYTES + 1,
    });
    expect(big.body.code).toBe('FILE_TOO_LARGE');

    const other = await developer('oth');
    const foreign = await uploadTarget(other, version.id, {
      platform: 'windows',
      fileName: 'tool.exe',
      size: 10,
    });
    expect(foreign.body.code).toBe('NOT_APP_OWNER');

    const ok = await uploadTarget(dev, version.id, {
      platform: 'windows',
      fileName: '../evil/Tool Setup.EXE',
      size: ZIP.length,
    });
    expect(ok.status).toBe(200);
    const target = ok.body as UploadTarget;
    expect(new URL(target.uploadUrl).pathname).toContain(quarantineKey(version.id, target.fileId));
    expect(new URL(target.uploadUrl).pathname).toContain(t.env.S3_BUCKET_QUARANTINE);
    const file = await t.prisma.appFile.findUniqueOrThrow({ where: { id: target.fileId } });
    expect(file).toMatchObject({
      fileName: 'Tool Setup.EXE',
      fileType: 'exe',
      scanStatus: 'awaiting_upload',
    });

    // The link is signed for exactly the declared size.
    expect((await upload(target, Buffer.alloc(ZIP.length + 5))).ok).toBe(false);
    expect((await upload(target, ZIP)).status).toBe(200);
  });

  it('submits only fully uploaded files, queues one scan, then freezes the version', async () => {
    const dev = await developer();
    const app = await createApp(dev);
    const version = await createVersion(dev, app.id);

    const empty = await t.http.post(`/api/v1/versions/${version.id}/submit`).set(bearer(dev));
    expect(empty.body.code).toBe('NO_FILES');

    const target = (
      await uploadTarget(dev, version.id, {
        platform: 'linux',
        fileName: 'tool.zip',
        size: ZIP.length,
      })
    ).body as UploadTarget;
    const missing = await t.http.post(`/api/v1/versions/${version.id}/submit`).set(bearer(dev));
    expect(missing.body).toMatchObject({
      code: 'FILE_NOT_UPLOADED',
      details: { fileId: target.fileId },
    });

    await upload(target, ZIP);
    const other = await developer('oth');
    const foreign = await t.http.post(`/api/v1/versions/${version.id}/submit`).set(bearer(other));
    expect(foreign.body.code).toBe('NOT_APP_OWNER');

    const res = await t.http
      .post(`/api/v1/versions/${version.id}/submit`)
      .set(bearer(dev))
      .expect(200);
    expect(res.body).toMatchObject({ status: 'scanning', files: [{ scanStatus: 'scanning' }] });
    expect(t.fileJobs.scans).toEqual([
      { versionId: version.id, submittedAt: res.body.submittedAt },
    ]);

    const again = await t.http.post(`/api/v1/versions/${version.id}/submit`).set(bearer(dev));
    expect(again.body.code).toBe('VERSION_NOT_SUBMITTABLE');
    const more = await uploadTarget(dev, version.id, {
      platform: 'windows',
      fileName: 'tool.zip',
      size: ZIP.length,
    });
    expect(more.body.code).toBe('VERSION_NOT_EDITABLE');
    const del = await t.http.delete(`/api/v1/files/${target.fileId}`).set(bearer(dev));
    expect(del.body.code).toBe('VERSION_NOT_EDITABLE');
  });

  it('undoes the submit when the queue is down', async () => {
    const dev = await developer();
    const app = await createApp(dev);
    const version = await createVersion(dev, app.id);
    const target = (
      await uploadTarget(dev, version.id, {
        platform: 'linux',
        fileName: 'tool.zip',
        size: ZIP.length,
      })
    ).body as UploadTarget;
    await upload(target, ZIP);
    t.fileJobs.failNext = true;
    const res = await t.http.post(`/api/v1/versions/${version.id}/submit`).set(bearer(dev));
    expect(res.status).toBe(503);
    const row = await t.prisma.appVersion.findUniqueOrThrow({ where: { id: version.id } });
    expect(row).toMatchObject({ scanStatus: 'draft', submittedAt: null });
  });

  it('retries only a failed scan, with a new attempt', async () => {
    const dev = await developer();
    const { versionId } = await submitted(dev);
    const early = await t.http.post(`/api/v1/versions/${versionId}/retry`).set(bearer(dev));
    expect(early.body.code).toBe('VERSION_NOT_RETRYABLE');

    await t.prisma.appVersion.update({
      where: { id: versionId },
      data: { scanStatus: 'scan_failed' },
    });
    await t.prisma.appFile.updateMany({
      where: { versionId },
      data: { scanStatus: 'scan_failed', scanResult: 'scanner_error' },
    });
    const res = await t.http
      .post(`/api/v1/versions/${versionId}/retry`)
      .set(bearer(dev))
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'scanning',
      files: [{ scanStatus: 'scanning', scanResult: null }],
    });
    expect(t.fileJobs.scans.map((s) => s.versionId)).toEqual([versionId, versionId]);
    expect(t.fileJobs.scans[0]!.submittedAt).not.toBe(t.fileJobs.scans[1]!.submittedAt);
  });

  it('never lets a rejected version change', async () => {
    const dev = await developer();
    const { versionId } = await submitted(dev);
    await t.prisma.appVersion.update({
      where: { id: versionId },
      data: { scanStatus: 'rejected', rejectCode: 'virus_found' },
    });
    for (const path of ['submit', 'retry']) {
      const res = await t.http.post(`/api/v1/versions/${versionId}/${path}`).set(bearer(dev));
      expect(res.status, path).toBe(409);
    }
    const upload = await uploadTarget(dev, versionId, {
      platform: 'windows',
      fileName: 'tool.zip',
      size: ZIP.length,
    });
    expect(upload.body.code).toBe('VERSION_NOT_EDITABLE');
  });
});

describe('review queue', () => {
  it('is only for moderators who passed two-factor, never for their own apps', async () => {
    const dev = await developer();
    const member = await registerUser(t, { prefix: 'mem' });
    const noMfa = await registerUser(t, { prefix: 'nomfa' });
    await t.prisma.userRole.create({ data: { userId: noMfa.id, role: 'moderator' } });
    const mod = await moderator();
    const { versionId } = await submitted(dev);
    await simulateCleanScan(versionId);

    expect((await t.http.get('/api/v1/admin/review-queue').set(bearer(dev))).status).toBe(403);
    expect((await t.http.get('/api/v1/admin/review-queue').set(bearer(member))).status).toBe(403);
    expect((await t.http.get('/api/v1/admin/review-queue').set(bearer(noMfa))).status).toBe(403);
    const decideAsDev = await t.http
      .post(`/api/v1/admin/versions/${versionId}/decision`)
      .set(bearer(dev))
      .send({ decision: 'approve' });
    expect(decideAsDev.status).toBe(403);

    const queue = await t.http.get('/api/v1/admin/review-queue').set(bearer(mod)).expect(200);
    const item = queue.body.find((i: { version: { id: string } }) => i.version.id === versionId);
    expect(item).toMatchObject({
      isFirstVersion: true,
      app: { githubUrl: 'https://github.com/octo-dev' },
      version: { status: 'in_review', files: [{ scanStatus: 'clean', sha256: sha256(ZIP) }] },
    });

    // A moderator who is also the developer of the app cannot approve it.
    await t.prisma.userRole.create({ data: { userId: dev.id, role: 'moderator' } });
    await enableTwoFactor(t, dev);
    const own = await t.http
      .post(`/api/v1/admin/versions/${versionId}/decision`)
      .set(bearer(dev))
      .send({ decision: 'approve' });
    expect(own.body.code).toBe('CANNOT_REVIEW_OWN');
  });

  it('approves: queues the publish job once and records it in the audit log', async () => {
    const dev = await developer();
    const mod = await moderator();
    const { versionId } = await submitted(dev);

    const early = await t.http
      .post(`/api/v1/admin/versions/${versionId}/decision`)
      .set(bearer(mod))
      .send({ decision: 'approve' });
    expect(early.body.code).toBe('VERSION_NOT_IN_REVIEW');

    await simulateCleanScan(versionId);
    const res = await t.http
      .post(`/api/v1/admin/versions/${versionId}/decision`)
      .set(bearer(mod))
      .send({ decision: 'approve' })
      .expect(200);
    expect(res.body).toEqual({ status: 'publishing' });
    expect(t.fileJobs.publishes).toEqual([{ versionId }]);

    const twice = await t.http
      .post(`/api/v1/admin/versions/${versionId}/decision`)
      .set(bearer(mod))
      .send({ decision: 'approve' });
    expect(twice.body.code).toBe('VERSION_NOT_IN_REVIEW');
    expect(t.fileJobs.publishes).toHaveLength(1);

    const audit = await t.prisma.auditLog.findMany({ where: { targetId: versionId } });
    expect(audit.map((a) => [a.action, a.actorId])).toEqual([['app_version.approve', mod.id]]);
    const owner = await t.http.get(`/api/v1/me/apps`).set(bearer(dev)).expect(200);
    expect(owner.body).toHaveLength(1);
    const queue = await t.http.get('/api/v1/admin/review-queue').set(bearer(mod)).expect(200);
    expect(queue.body.map((i: { version: { id: string } }) => i.version.id)).not.toContain(
      versionId,
    );
  });

  it('rejects with a reason that reaches the developer, not the public', async () => {
    const dev = await developer();
    const mod = await moderator();
    const { app, versionId } = await submitted(dev);
    await simulateCleanScan(versionId);

    const noReason = await t.http
      .post(`/api/v1/admin/versions/${versionId}/decision`)
      .set(bearer(mod))
      .send({ decision: 'reject', reason: ' ' });
    expect(noReason.body.code).toBe('REJECT_REASON_REQUIRED');

    await t.http
      .post(`/api/v1/admin/versions/${versionId}/decision`)
      .set(bearer(mod))
      .send({ decision: 'reject', reason: 'Тайлбар файлтай таарахгүй байна' })
      .expect(200);
    const detail = await t.http.get(`/api/v1/apps/${app.slug}`).set(bearer(dev)).expect(200);
    expect(detail.body.versions[0]).toMatchObject({
      status: 'rejected',
      rejectCode: 'moderator',
      rejectReason: 'Тайлбар файлтай таарахгүй байна',
    });
    const mail = t.mailer.lastTo(dev.email);
    expect(mail).toMatchObject({
      template: 'version_rejected',
      params: { reason: 'Тайлбар файлтай таарахгүй байна', version: '1.0.0' },
    });
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { targetId: versionId } });
    expect(audit).toMatchObject({
      action: 'app_version.reject',
      reason: 'Тайлбар файлтай таарахгүй байна',
    });
  });

  it('gives moderators a short link to a clean file in review, and never to an infected one', async () => {
    const dev = await developer();
    const mod = await moderator();
    const { versionId, fileId } = await submitted(dev);
    const scanning = await t.http
      .post(`/api/v1/admin/files/${fileId}/download-url`)
      .set(bearer(mod));
    expect(scanning.body.code).toBe('DOWNLOAD_UNAVAILABLE');

    await simulateCleanScan(versionId);
    const res = await t.http
      .post(`/api/v1/admin/files/${fileId}/download-url`)
      .set(bearer(mod))
      .expect(200);
    const file = await fetch(res.body.url);
    expect(Buffer.from(await file.arrayBuffer()).equals(ZIP)).toBe(true);
    expect(file.headers.get('content-disposition')).toMatch(/^attachment;/);

    await t.prisma.appFile.update({
      where: { id: fileId },
      data: { scanStatus: 'infected', scanResult: 'Eicar-Test-Signature' },
    });
    const infected = await t.http
      .post(`/api/v1/admin/files/${fileId}/download-url`)
      .set(bearer(mod));
    expect(infected.body.code).toBe('DOWNLOAD_UNAVAILABLE');
  });
});

describe('downloads and the catalogue', () => {
  it('signs a 5-minute link only for a published clean file, for members, and counts users', async () => {
    const dev = await developer();
    const { app, versionId, fileId } = await submitted(dev);

    const anon = await t.http.post(`/api/v1/files/${fileId}/download-url`);
    expect(anon.status).toBe(401);
    const member = await registerUser(t, { prefix: 'dl' });
    const unpublished = await t.http
      .post(`/api/v1/files/${fileId}/download-url`)
      .set(bearer(member));
    expect(unpublished.body.code).toBe('FILE_NOT_FOUND');

    await simulateCleanScan(versionId);
    await simulatePublish(app.id, versionId);

    const unverified = await registerUser(t, { prefix: 'unv', verify: false });
    const refused = await t.http
      .post(`/api/v1/files/${fileId}/download-url`)
      .set(bearer(unverified));
    expect(refused.status).toBe(403);

    const before = Date.now();
    const res = await t.http
      .post(`/api/v1/files/${fileId}/download-url`)
      .set(bearer(member))
      .expect(200);
    expect(res.body).toMatchObject({ fileName: 'tool.zip', sha256: sha256(ZIP) });
    const expires = Date.parse(res.body.expiresAt) - before;
    expect(expires).toBeGreaterThan(290_000);
    expect(expires).toBeLessThanOrEqual(301_000);
    const url = new URL(res.body.url);
    expect(url.pathname).toContain(t.env.S3_BUCKET_PUBLIC);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    const file = await fetch(res.body.url);
    expect(Buffer.from(await file.arrayBuffer()).equals(ZIP)).toBe(true);
    expect(file.headers.get('content-disposition')).toMatch(/^attachment;/);

    // Two links for the same person count as one user.
    await t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member)).expect(200);
    expect(await t.prisma.download.count({ where: { fileId } })).toBe(2);
    const detail = await t.http.get(`/api/v1/apps/${app.slug}`).expect(200);
    expect(detail.body).toMatchObject({
      status: 'published',
      latestVersion: '1.0.0',
      platforms: ['windows'],
      downloadUsers: 1,
      viewerIsOwner: false,
    });
    expect(detail.body.versions[0].files[0]).toMatchObject({
      downloadable: true,
      scanStatus: 'clean',
      scanResult: null,
    });
  });

  it('stops downloads of a suspended file or a taken-down version', async () => {
    const dev = await developer();
    const member = await registerUser(t, { prefix: 'dl' });
    const { app, versionId, fileId } = await submitted(dev);
    await simulateCleanScan(versionId);
    await simulatePublish(app.id, versionId);

    await t.prisma.appFile.update({ where: { id: fileId }, data: { downloadsSuspended: true } });
    const suspended = await t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member));
    expect(suspended.body.code).toBe('DOWNLOAD_UNAVAILABLE');
    const detail = await t.http.get(`/api/v1/apps/${app.slug}`).expect(200);
    expect(detail.body.versions[0].files[0]).toMatchObject({
      downloadable: false,
      downloadsSuspended: true,
    });

    await t.prisma.appFile.update({ where: { id: fileId }, data: { downloadsSuspended: false } });
    await t.prisma.appVersion.update({
      where: { id: versionId },
      data: { scanStatus: 'taken_down' },
    });
    const takenDown = await t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member));
    expect(takenDown.body.code).toBe('FILE_NOT_FOUND');
  });

  it('never signs a link for a file of a rejected version (EICAR)', async () => {
    const dev = await developer();
    const member = await registerUser(t, { prefix: 'dl' });
    const { versionId, fileId } = await submitted(dev);
    await t.prisma.appFile.update({
      where: { id: fileId },
      data: { scanStatus: 'infected', scanResult: 'Eicar-Test-Signature', sha256: sha256(ZIP) },
    });
    await t.prisma.appVersion.update({
      where: { id: versionId },
      data: { scanStatus: 'rejected', rejectCode: 'virus_found' },
    });
    const res = await t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member));
    expect(res.status).toBe(404);
    // The database itself refuses a public copy of a file that is not clean.
    await expect(
      t.prisma.appFile.update({
        where: { id: fileId },
        data: { publicKey: publicFileKey(fileId) },
      }),
    ).rejects.toThrow();
  });

  it('lists published apps by category, search and popularity, page by page', async () => {
    const dev = await developer();
    const fans = [
      await registerUser(t, { prefix: 'fan' }),
      await registerUser(t, { prefix: 'fan' }),
    ];
    const marker = `zx${Date.now().toString(36)}`;
    const made: { slug: string; fileId: string }[] = [];
    for (const [i, category] of (['games', 'games', 'education'] as const).entries()) {
      const app = await createApp(dev, { name: `${marker} ${i}`, category });
      const version = await createVersion(dev, app.id);
      const target = (
        await uploadTarget(dev, version.id, {
          platform: 'any',
          fileName: 'a.zip',
          size: ZIP.length,
        })
      ).body as UploadTarget;
      await upload(target, ZIP);
      await t.http.post(`/api/v1/versions/${version.id}/submit`).set(bearer(dev)).expect(200);
      await simulateCleanScan(version.id);
      await simulatePublish(app.id, version.id);
      made.push({ slug: app.slug, fileId: target.fileId });
    }
    // The first app gets two users, the third one.
    for (const fan of fans) {
      await t.http
        .post(`/api/v1/files/${made[0]!.fileId}/download-url`)
        .set(bearer(fan))
        .expect(200);
    }
    await t.http
      .post(`/api/v1/files/${made[2]!.fileId}/download-url`)
      .set(bearer(fans[0]!))
      .expect(200);

    const slugs = (res: Response) => res.body.items.map((a: { slug: string }) => a.slug);
    const search = await t.http.get('/api/v1/apps').query({ q: marker }).expect(200);
    expect(slugs(search)).toEqual([made[2]!.slug, made[1]!.slug, made[0]!.slug]);

    const games = await t.http
      .get('/api/v1/apps')
      .query({ q: marker, category: 'games' })
      .expect(200);
    expect(slugs(games)).toEqual([made[1]!.slug, made[0]!.slug]);

    const popular = await t.http
      .get('/api/v1/apps')
      .query({ q: marker, sort: 'popular' })
      .expect(200);
    expect(slugs(popular)).toEqual([made[0]!.slug, made[2]!.slug, made[1]!.slug]);
    expect(popular.body.items[0].downloadUsers).toBe(2);

    const first = await t.http
      .get('/api/v1/apps')
      .query({ q: marker, sort: 'popular', limit: 2 })
      .expect(200);
    const second = await t.http
      .get('/api/v1/apps')
      .query({ q: marker, sort: 'popular', limit: 2, cursor: first.body.nextCursor })
      .expect(200);
    expect([...slugs(first), ...slugs(second)]).toEqual(slugs(popular));
    expect(second.body.nextCursor).toBeNull();

    // A cursor from another sort order is a client error.
    const mixed = await t.http
      .get('/api/v1/apps')
      .query({ sort: 'new', cursor: first.body.nextCursor });
    expect(mixed.status).toBe(400);
    // % and _ are matched literally.
    const literal = await t.http.get('/api/v1/apps').query({ q: '%' }).expect(200);
    expect(slugs(literal)).not.toContain(made[0]!.slug);
  });
});

describe('GitHub links', () => {
  const LINK = 'https://github.com/bat/my-tool/releases/download/v1.0.0/tool.zip';
  const PAGE = 'https://github.com/bat/my-tool/releases/tag/v1.0.0';
  const addLink = (owner: Account, versionId: string, url = LINK, platform = 'windows') =>
    t.http
      .post(`/api/v1/versions/${versionId}/github-link`)
      .set(bearer(owner))
      .send({ platform, url });

  /** What the worker does with a version of links alone. */
  async function toReview(versionId: string) {
    await t.prisma.appVersion.update({
      where: { id: versionId },
      data: { scanStatus: 'in_review' },
    });
  }

  async function publishedLink(dev: Account) {
    const app = await createApp(dev);
    const version = await createVersion(dev, app.id);
    const added = await addLink(dev, version.id).expect(200);
    await t.http.post(`/api/v1/versions/${version.id}/submit`).set(bearer(dev)).expect(200);
    await t.prisma.appVersion.update({
      where: { id: version.id },
      data: { scanStatus: 'published', publishedAt: new Date() },
    });
    await t.prisma.app.update({
      where: { id: app.id },
      data: { status: 'published', publishedAt: new Date() },
    });
    return { app, versionId: version.id, fileId: added.body.files[0].id as string };
  }

  it('adds a GitHub page to a draft, only for the owner and only from GitHub', async () => {
    const dev = await developer();
    const app = await createApp(dev);
    const version = await createVersion(dev, app.id);

    const foreign = await addLink(await developer('oth'), version.id);
    expect(foreign.body.code).toBe('NOT_APP_OWNER');
    const elsewhere = await addLink(dev, version.id, LINK.replace('github.com', 'example.com'));
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.body.code).toBe('LINK_NOT_ALLOWED');
    const project = await addLink(dev, version.id, 'https://github.com/bat/my-tool').expect(200);
    expect(project.body.files[0]).toMatchObject({
      fileName: 'bat/my-tool',
      externalUrl: 'https://github.com/bat/my-tool',
    });

    const res = await addLink(dev, version.id, `${LINK}?x=1`).expect(200);
    expect(res.body.files).toHaveLength(1);
    expect(res.body.files[0]).toMatchObject({
      fileName: 'tool.zip',
      size: null,
      sha256: null,
      scanStatus: 'not_scanned',
      githubRepository: 'bat/my-tool',
      externalUrl: PAGE,
      downloadable: false,
    });
  });

  it('keeps one file per platform when an upload and a link replace each other', async () => {
    const dev = await developer();
    const app = await createApp(dev);
    const version = await createVersion(dev, app.id);
    const body = { platform: 'windows', fileName: 'tool.zip', size: ZIP.length };
    const target = (await uploadTarget(dev, version.id, body)).body as UploadTarget;
    await upload(target, ZIP);

    const linked = await addLink(dev, version.id).expect(200);
    expect(linked.body.files).toHaveLength(1);
    expect(linked.body.files[0].githubRepository).toBe('bat/my-tool');
    expect(
      await statObject(s3, {
        bucket: t.env.S3_BUCKET_QUARANTINE,
        key: quarantineKey(version.id, target.fileId),
      }),
    ).toBeNull();

    expect((await uploadTarget(dev, version.id, body)).status).toBe(200);
    const files = await t.prisma.appFile.findMany({ where: { versionId: version.id } });
    expect(files).toHaveLength(1);
    expect(files[0]!.externalUrl).toBeNull();

    await addLink(dev, version.id, LINK, 'linux').expect(200);
    const link = await t.prisma.appFile.findFirstOrThrow({
      where: { versionId: version.id, platform: 'linux' },
    });
    const left = await t.http.delete(`/api/v1/files/${link.id}`).set(bearer(dev)).expect(200);
    expect(left.body.files).toHaveLength(1);
  });

  it('with review on, goes to the moderator, who sees the address but gets no scanned copy', async () => {
    const dev = await developer();
    const mod = await moderator();
    const app = await createApp(dev);
    const version = await createVersion(dev, app.id);
    const added = await addLink(dev, version.id).expect(200);
    const fileId = added.body.files[0].id as string;
    await t.http.post(`/api/v1/versions/${version.id}/submit`).set(bearer(dev)).expect(200);
    expect(t.fileJobs.scans.map((job) => job.versionId)).toContain(version.id);
    const file = await t.prisma.appFile.findUniqueOrThrow({ where: { id: fileId } });
    expect(file.scanStatus).toBe('not_scanned');
    const late = await addLink(dev, version.id);
    expect(late.body.code).toBe('VERSION_NOT_EDITABLE');

    await toReview(version.id);
    const queue = await t.http.get('/api/v1/admin/review-queue').set(bearer(mod)).expect(200);
    const item = queue.body.find((i: { version: { id: string } }) => i.version.id === version.id);
    expect(item.version.files[0]).toMatchObject({ externalUrl: PAGE, scanStatus: 'not_scanned' });
    const copy = await t.http.post(`/api/v1/admin/files/${fileId}/download-url`).set(bearer(mod));
    expect(copy.body.code).toBe('DOWNLOAD_UNAVAILABLE');

    const member = await registerUser(t, { prefix: 'dl' });
    const early = await t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member));
    expect(early.body.code).toBe('FILE_NOT_FOUND');

    await t.http
      .post(`/api/v1/admin/versions/${version.id}/decision`)
      .set(bearer(mod))
      .send({ decision: 'approve' })
      .expect(200);
    expect(t.fileJobs.publishes.map((job) => job.versionId)).toContain(version.id);
  });

  it('gives members the GitHub page, marked as not scanned, and does not call that a download', async () => {
    const dev = await developer();
    const { app, fileId } = await publishedLink(dev);
    const member = await registerUser(t, { prefix: 'dl' });

    await t.http.post(`/api/v1/files/${fileId}/download-url`).expect(401);
    const res = await t.http
      .post(`/api/v1/files/${fileId}/download-url`)
      .set(bearer(member))
      .expect(200);
    expect(res.body).toEqual({ url: PAGE, expiresAt: null, fileName: 'tool.zip', sha256: null });

    const detail = await t.http.get(`/api/v1/apps/${app.slug}`).expect(200);
    expect(detail.body.downloadUsers).toBe(0);
    expect(detail.body.versions[0].files[0]).toMatchObject({
      downloadable: true,
      scanStatus: 'not_scanned',
      githubRepository: 'bat/my-tool',
      // The address itself is given only through download-url, where the state is checked.
      externalUrl: null,
    });
  });

  it('stops when a moderator suspends downloads or takes the version down', async () => {
    const dev = await developer();
    const mod = await moderator();
    const member = await registerUser(t, { prefix: 'dl' });
    const { versionId, fileId } = await publishedLink(dev);
    const act = (action: string) =>
      t.http
        .post('/api/v1/admin/moderation')
        .set(bearer(mod))
        .send({ action, targetType: 'app_version', targetId: versionId, reason: 'Гомдол ирсэн' });
    const ask = () => t.http.post(`/api/v1/files/${fileId}/download-url`).set(bearer(member));

    expect((await act('suspend_downloads')).status).toBeLessThan(300);
    expect((await ask()).body.code).toBe('DOWNLOAD_UNAVAILABLE');
    expect((await act('resume_downloads')).status).toBeLessThan(300);
    await ask().expect(200);
    // There is no copy here to scan again.
    expect((await act('rescan')).body.code).toBe('ACTION_NOT_ALLOWED');
    expect((await act('take_down')).status).toBeLessThan(300);
    expect((await ask()).body.code).toBe('FILE_NOT_FOUND');
  });

  it('the database keeps links from ever looking scanned, and other sites out', async () => {
    const { fileId } = await publishedLink(await developer());
    const change = (data: Parameters<typeof t.prisma.appFile.update>[0]['data']) =>
      t.prisma.appFile.update({ where: { id: fileId }, data });
    await expect(change({ scanStatus: 'clean', sha256: 'a'.repeat(64) })).rejects.toThrow();
    await expect(change({ publicKey: publicFileKey(fileId) })).rejects.toThrow();
    await expect(change({ externalUrl: 'https://example.com/a.zip' })).rejects.toThrow();
    await expect(change({ externalUrl: null })).rejects.toThrow();
  });
});
