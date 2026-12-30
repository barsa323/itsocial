/**
 * Integration tests of the scan and publish jobs against real PostgreSQL, SeaweedFS and ClamAV
 * (docker compose). They fail, not skip, when a service is down.
 *
 * The task's acceptance rule for step 4: a clean file gets published; the EICAR test file is
 * rejected and can never reach the public bucket.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { loadServerEnv } from '@itp/config';
import { createPrismaClient } from '@itp/db';
import { createStorageClient } from '@itp/storage';
import { type EmailJob, quarantineKey } from '@itp/types';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import {
  failPendingRescan,
  failStuckScans,
  type FilesDeps,
  publishVersion,
  rescanVersion,
  revertApproval,
  scanVersion,
} from '../src/files';
import { EICAR, storedZip } from './support/zip';

const env = loadServerEnv();
const prisma = createPrismaClient(inject('databaseUrl'));
const s3 = createStorageClient({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
});
const run = randomUUID().slice(0, 8);
const buckets = { quarantine: `itp-wtest-${run}-q`, public: `itp-wtest-${run}-p` };
const emails: EmailJob[] = [];

function deps(overrides: Partial<FilesDeps> = {}): FilesDeps {
  return {
    prisma,
    s3,
    buckets,
    clamd: { host: env.CLAMAV_HOST, port: env.CLAMAV_PORT },
    maxUploadBytes: env.MAX_UPLOAD_BYTES,
    reviewAllVersions: true,
    webOrigin: 'http://localhost:3000',
    enqueueEmail: async (job) => {
      emails.push(job);
    },
    ...overrides,
  };
}

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
/** A valid, harmless ZIP archive. */
const CLEAN_ZIP = storedZip([{ name: 'readme.txt', data: Buffer.from('Сайн байна уу\n') }]);

let counter = 0;
let ownerId: string;

async function listKeys(bucket: string): Promise<string[]> {
  const listed = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
  return (listed.Contents ?? []).map((o) => o.Key!);
}

async function readPublic(key: string): Promise<Buffer> {
  const res = await s3.send(new GetObjectCommand({ Bucket: buckets.public, Key: key }));
  return Buffer.from(await res.Body!.transformToByteArray());
}

/** Creates an app with one version in "scanning", as POST /versions/{id}/submit leaves it. */
async function submittedVersion(
  files: {
    fileName: string;
    fileType: string;
    data: Buffer | null;
    platform?: 'windows' | 'linux';
  }[],
  options: { appId?: string; version?: string } = {},
) {
  counter += 1;
  const appId =
    options.appId ??
    (
      await prisma.app.create({
        data: {
          ownerId,
          slug: `app-${run}-${counter}`,
          name: `Тест ${counter}`,
          summary: 'Интеграцийн тестийн программ',
          category: 'utilities',
        },
      })
    ).id;
  const submittedAt = new Date();
  const version = await prisma.appVersion.create({
    data: { appId, version: options.version ?? '1.0.0', scanStatus: 'scanning', submittedAt },
  });
  const fileIds: string[] = [];
  for (const [index, file] of files.entries()) {
    const id = randomUUID();
    const key = quarantineKey(version.id, id);
    if (file.data) {
      await s3.send(
        new PutObjectCommand({ Bucket: buckets.quarantine, Key: key, Body: file.data }),
      );
    }
    await prisma.appFile.create({
      data: {
        id,
        versionId: version.id,
        storageKey: key,
        fileName: file.fileName,
        fileType: file.fileType,
        size: BigInt(file.data?.length || 1),
        platform: file.platform ?? (index === 0 ? 'windows' : 'linux'),
        scanStatus: 'scanning',
      },
    });
    fileIds.push(id);
  }
  return {
    appId,
    versionId: version.id,
    fileIds,
    job: { versionId: version.id, submittedAt: submittedAt.toISOString() },
  };
}

const GITHUB_LINK = 'https://github.com/bat/tool/releases/tag/v1';

async function addGithubLink(versionId: string, platform: 'macos' | 'android' = 'macos') {
  const file = await prisma.appFile.create({
    data: {
      versionId,
      externalUrl: GITHUB_LINK,
      fileName: 'tool.zip',
      fileType: 'zip',
      platform,
      scanStatus: 'not_scanned',
    },
  });
  return file.id;
}

async function approve(versionId: string) {
  await prisma.appVersion.update({ where: { id: versionId }, data: { reviewedAt: new Date() } });
}

beforeAll(async () => {
  await s3.send(new CreateBucketCommand({ Bucket: buckets.quarantine }));
  await s3.send(new CreateBucketCommand({ Bucket: buckets.public }));
  const owner = await prisma.user.create({
    data: {
      email: `owner-${run}@example.com`,
      username: `owner_${run}`,
      passwordHash: 'not-used',
      emailVerifiedAt: new Date(),
    },
  });
  ownerId = owner.id;
});

beforeEach(() => {
  emails.length = 0;
});

afterAll(async () => {
  for (const bucket of Object.values(buckets)) {
    for (const key of await listKeys(bucket)) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    }
    await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
  }
  await prisma.$disconnect();
});

describe('scan and publish (integration)', () => {
  it('publishes a clean file: scan → in_review → approve → exact bytes in the public bucket', async () => {
    const v = await submittedVersion([{ fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP }]);

    await expect(scanVersion(deps(), v.job)).resolves.toEqual({ outcome: 'in_review' });
    const scanned = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(scanned).toMatchObject({
      scanStatus: 'clean',
      sha256: sha256(CLEAN_ZIP),
      size: BigInt(CLEAN_ZIP.length),
      publicKey: null,
    });
    // Not yet approved: nothing public.
    expect(await listKeys(buckets.public)).not.toContain(`files/${v.fileIds[0]}`);

    await approve(v.versionId);
    await expect(publishVersion(deps(), { versionId: v.versionId })).resolves.toEqual({
      outcome: 'published',
    });

    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(file.publicKey).toBe(`files/${v.fileIds[0]}`);
    expect((await readPublic(file.publicKey!)).equals(CLEAN_ZIP)).toBe(true);
    const version = await prisma.appVersion.findUniqueOrThrow({ where: { id: v.versionId } });
    expect(version.scanStatus).toBe('published');
    expect(version.publishedAt).not.toBeNull();
    const app = await prisma.app.findUniqueOrThrow({ where: { id: v.appId } });
    expect(app.status).toBe('published');
    expect(emails.map((e) => e.template)).toEqual(['version_published']);
    expect(emails[0]!.params.link).toBe(`http://localhost:3000/publish/${app.slug}`);
    // Step 5: the developer is also told inside the site.
    const notes = await prisma.notification.findMany({ where: { targetId: v.versionId } });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      userId: ownerId,
      kind: 'version_published',
      actorId: null,
      data: { app: app.name, slug: app.slug, version: '1.0.0' },
    });
  });

  it('rejects the EICAR test file, stores the signature, and never makes it public', async () => {
    const v = await submittedVersion([{ fileName: 'setup.exe', fileType: 'exe', data: EICAR }]);

    await expect(scanVersion(deps(), v.job)).resolves.toEqual({ outcome: 'rejected' });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(file.scanStatus).toBe('infected');
    expect(file.scanResult).toMatch(/Eicar/i);
    expect(file.publicKey).toBeNull();
    const version = await prisma.appVersion.findUniqueOrThrow({ where: { id: v.versionId } });
    expect(version).toMatchObject({ scanStatus: 'rejected', rejectCode: 'virus_found' });
    expect(emails.map((e) => e.template)).toEqual(['version_rejected']);
    expect(emails[0]!.params.reason).toMatch(/Вирус илэрсэн: .*Eicar/i);

    // Even a forged approval cannot publish it: the publish job only takes in_review versions.
    await approve(v.versionId);
    await expect(publishVersion(deps(), { versionId: v.versionId })).resolves.toEqual({
      outcome: 'skipped',
    });
    expect(await listKeys(buckets.public)).not.toContain(`files/${v.fileIds[0]}`);
  });

  it('finds EICAR inside a ZIP archive too', async () => {
    const zip = storedZip([
      { name: 'readme.txt', data: Buffer.from('hello') },
      { name: 'bin/eicar.com', data: EICAR },
    ]);
    const v = await submittedVersion([{ fileName: 'bundle.zip', fileType: 'zip', data: zip }]);
    await expect(scanVersion(deps(), v.job)).resolves.toEqual({ outcome: 'rejected' });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(file.scanStatus).toBe('infected');
  });

  it('rejects the whole version when one of its files is infected', async () => {
    const v = await submittedVersion([
      { fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP },
      {
        fileName: 'tool-linux.zip',
        fileType: 'zip',
        data: storedZip([{ name: 'x', data: EICAR }]),
      },
    ]);
    await expect(scanVersion(deps(), v.job)).resolves.toEqual({ outcome: 'rejected' });
    const files = await prisma.appFile.findMany({ where: { versionId: v.versionId } });
    expect(files.map((f) => f.scanStatus).sort()).toEqual(['clean', 'infected']);
  });

  it('rejects a file whose bytes are not the type its name claims', async () => {
    const script = Buffer.from('#!/bin/sh\necho hello\n');
    const v = await submittedVersion([{ fileName: 'setup.exe', fileType: 'exe', data: script }]);
    await expect(scanVersion(deps(), v.job)).resolves.toEqual({ outcome: 'rejected' });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(file).toMatchObject({ scanStatus: 'invalid', scanResult: 'type_mismatch' });
    const version = await prisma.appVersion.findUniqueOrThrow({ where: { id: v.versionId } });
    expect(version.rejectCode).toBe('invalid_file');
  });

  it('marks scan_failed, never clean, when ClamAV is unreachable', async () => {
    const v = await submittedVersion([{ fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP }]);
    const down = deps({ clamd: { host: '127.0.0.1', port: 1 } });
    await expect(scanVersion(down, v.job)).resolves.toEqual({ outcome: 'scan_failed' });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(file).toMatchObject({
      scanStatus: 'scan_failed',
      scanResult: 'scanner_error',
      sha256: null,
    });
    expect(emails.map((e) => e.template)).toEqual(['version_scan_failed']);
  });

  it('marks scan_failed when the file is over the size limit', async () => {
    const v = await submittedVersion([{ fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP }]);
    await expect(scanVersion(deps({ maxUploadBytes: 10 }), v.job)).resolves.toEqual({
      outcome: 'scan_failed',
    });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(file).toMatchObject({ scanStatus: 'scan_failed', scanResult: 'too_large' });
  });

  it('marks scan_failed when the upload never arrived', async () => {
    const v = await submittedVersion([{ fileName: 'tool.zip', fileType: 'zip', data: null }]);
    await expect(scanVersion(deps(), v.job)).resolves.toEqual({ outcome: 'scan_failed' });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(file.scanResult).toBe('missing_upload');
  });

  it('refuses to publish bytes that changed after the scan (hash mismatch)', async () => {
    const v = await submittedVersion([{ fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP }]);
    await scanVersion(deps(), v.job);
    // Someone replaces the object through a still-valid upload link after the scan.
    const swapped = storedZip([{ name: 'readme.txt', data: Buffer.from('other bytes') }]);
    await s3.send(
      new PutObjectCommand({
        Bucket: buckets.quarantine,
        Key: quarantineKey(v.versionId, v.fileIds[0]!),
        Body: swapped,
      }),
    );
    await approve(v.versionId);

    await expect(publishVersion(deps(), { versionId: v.versionId })).resolves.toEqual({
      outcome: 'rejected',
    });
    const version = await prisma.appVersion.findUniqueOrThrow({ where: { id: v.versionId } });
    expect(version).toMatchObject({ scanStatus: 'rejected', rejectCode: 'file_changed' });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(file).toMatchObject({
      scanStatus: 'invalid',
      scanResult: 'file_changed',
      publicKey: null,
    });
    expect(await listKeys(buckets.public)).not.toContain(`files/${v.fileIds[0]}`);
  });

  it('ignores a job from an older attempt', async () => {
    const v = await submittedVersion([{ fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP }]);
    const stale = { ...v.job, submittedAt: new Date(Date.now() - 60_000).toISOString() };
    await expect(scanVersion(deps(), stale)).resolves.toEqual({ outcome: 'skipped' });
    const version = await prisma.appVersion.findUniqueOrThrow({ where: { id: v.versionId } });
    expect(version.scanStatus).toBe('scanning');
  });

  it('without REVIEW_ALL_VERSIONS: a clean version publishes by itself, a virus still does not', async () => {
    const noReview = deps({ reviewAllVersions: false });
    const clean = await submittedVersion([
      { fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP },
    ]);
    await expect(scanVersion(noReview, clean.job)).resolves.toEqual({ outcome: 'published' });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: clean.fileIds[0] } });
    expect((await readPublic(file.publicKey!)).equals(CLEAN_ZIP)).toBe(true);
    const app = await prisma.app.findUniqueOrThrow({ where: { id: clean.appId } });
    expect(app.status).toBe('published');

    const infected = await submittedVersion([
      { fileName: 'tool.zip', fileType: 'zip', data: EICAR },
    ]);
    await expect(scanVersion(noReview, infected.job)).resolves.toEqual({ outcome: 'rejected' });
    const bad = await prisma.appFile.findUniqueOrThrow({ where: { id: infected.fileIds[0] } });
    expect(bad.publicKey).toBeNull();
  });

  it('returns a version to the review queue when publishing gave up', async () => {
    const v = await submittedVersion([{ fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP }]);
    await scanVersion(deps(), v.job);
    await approve(v.versionId);
    await revertApproval(prisma, v.versionId);
    const version = await prisma.appVersion.findUniqueOrThrow({ where: { id: v.versionId } });
    expect(version).toMatchObject({ scanStatus: 'in_review', reviewedAt: null });
  });

  it('turns scans that never finished into scan_failed', async () => {
    const v = await submittedVersion([{ fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP }]);
    await prisma.appVersion.update({
      where: { id: v.versionId },
      data: { submittedAt: new Date(Date.now() - 2 * 60 * 60_000) },
    });
    expect(await failStuckScans(prisma, 60 * 60_000)).toBe(1);
    const version = await prisma.appVersion.findUniqueOrThrow({ where: { id: v.versionId } });
    expect(version.scanStatus).toBe('scan_failed');
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect(file).toMatchObject({ scanStatus: 'scan_failed', scanResult: 'timeout' });
  });
});

/** A version that went through scan, approval and publishing, as members see it. */
async function publishedVersion() {
  const v = await submittedVersion([{ fileName: 'tool.zip', fileType: 'zip', data: CLEAN_ZIP }]);
  await scanVersion(deps(), v.job);
  await approve(v.versionId);
  await publishVersion(deps(), { versionId: v.versionId });
  const fileId = v.fileIds[0]!;
  // What POST /admin/moderation {action: "rescan"} does before queueing the job.
  await prisma.appFile.update({ where: { id: fileId }, data: { rescanResult: 'pending' } });
  return { ...v, fileId, publicKey: `files/${fileId}` };
}

async function replacePublic(key: string, body: Buffer) {
  await s3.send(new PutObjectCommand({ Bucket: buckets.public, Key: key, Body: body }));
}

describe('rescan after a report (integration, step 5)', () => {
  it('records "clean" for an unchanged public copy and changes nothing else', async () => {
    const v = await publishedVersion();
    await expect(rescanVersion(deps(), { versionId: v.versionId })).resolves.toEqual({
      outcome: 'rescanned',
    });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileId } });
    expect(file).toMatchObject({ rescanResult: 'clean', downloadsSuspended: false });
    expect(file.rescannedAt).not.toBeNull();
    const version = await prisma.appVersion.findUniqueOrThrow({ where: { id: v.versionId } });
    expect(version.scanStatus).toBe('published');
  });

  it('reports a virus in the public copy but leaves the decision to the moderator', async () => {
    const v = await publishedVersion();
    await replacePublic(v.publicKey, EICAR);
    await rescanVersion(deps(), { versionId: v.versionId });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileId } });
    expect(file.rescanResult).toMatch(/^infected:.*EICAR/i);
    // Approval item 7: only a moderator turns downloads off; the scan only reports.
    expect(file.downloadsSuspended).toBe(false);
    const version = await prisma.appVersion.findUniqueOrThrow({ where: { id: v.versionId } });
    expect(version.scanStatus).toBe('published');
  });

  it('reports "file_changed" when the public bytes no longer match the stored SHA-256', async () => {
    const v = await publishedVersion();
    await replacePublic(v.publicKey, storedZip([{ name: 'a.txt', data: Buffer.from('changed') }]));
    await rescanVersion(deps(), { versionId: v.versionId });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileId } });
    expect(file.rescanResult).toBe('file_changed');
  });

  it('reports "failed:scanner_error", never clean, when ClamAV is unreachable', async () => {
    const v = await publishedVersion();
    await rescanVersion(deps({ clamd: { host: '127.0.0.1', port: 1 } }), {
      versionId: v.versionId,
    });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileId } });
    expect(file.rescanResult).toBe('failed:scanner_error');
  });

  it('skips a job with nothing pending and marks copies taken down meanwhile', async () => {
    const v = await publishedVersion();
    await prisma.appFile.update({ where: { id: v.fileId }, data: { publicKey: null } });
    await rescanVersion(deps(), { versionId: v.versionId });
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileId } });
    expect(file.rescanResult).toBe('failed:not_public');
    await expect(rescanVersion(deps(), { versionId: v.versionId })).resolves.toEqual({
      outcome: 'skipped',
    });
  });

  it('marks a crashed rescan as failed so it is never pending for ever', async () => {
    const v = await publishedVersion();
    await failPendingRescan(prisma, v.versionId);
    const file = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileId } });
    expect(file.rescanResult).toBe('failed:worker_error');
  });
});

describe('GitHub links', () => {
  const statusOf = async (id: string) =>
    (await prisma.appVersion.findUniqueOrThrow({ where: { id } })).scanStatus;

  it('with review on, waits for a moderator and publishes once approved', async () => {
    const v = await submittedVersion([]);
    const linkId = await addGithubLink(v.versionId);
    // Works without a scanner: there is nothing to scan.
    const result = await scanVersion(deps({ clamd: { host: '127.0.0.1', port: 1 } }), v.job);
    expect(result.outcome).toBe('in_review');
    expect(await statusOf(v.versionId)).toBe('in_review');

    // Without an approval nothing is published.
    expect((await publishVersion(deps(), { versionId: v.versionId })).outcome).toBe('skipped');
    await approve(v.versionId);
    expect((await publishVersion(deps(), { versionId: v.versionId })).outcome).toBe('published');
    const link = await prisma.appFile.findUniqueOrThrow({ where: { id: linkId } });
    expect(link).toMatchObject({ scanStatus: 'not_scanned', publicKey: null, sha256: null });
  });

  it('publishes at once when no review is asked for', async () => {
    const v = await submittedVersion([]);
    const linkId = await addGithubLink(v.versionId);
    const noReview = deps({
      reviewAllVersions: false,
      clamd: { host: '127.0.0.1', port: 1 },
    });
    expect((await scanVersion(noReview, v.job)).outcome).toBe('published');
    const link = await prisma.appFile.findUniqueOrThrow({ where: { id: linkId } });
    expect(link).toMatchObject({ scanStatus: 'not_scanned', publicKey: null });
  });

  it('still rejects a version whose uploaded file has a virus', async () => {
    const v = await submittedVersion([{ fileName: 'a.zip', fileType: 'zip', data: EICAR }]);
    const linkId = await addGithubLink(v.versionId);
    const noReview = deps({ reviewAllVersions: false });
    expect((await scanVersion(noReview, v.job)).outcome).toBe('rejected');
    const link = await prisma.appFile.findUniqueOrThrow({ where: { id: linkId } });
    expect(link.scanStatus).toBe('not_scanned');
  });

  it('copies the uploads and leaves the links when a mixed version is approved', async () => {
    const v = await submittedVersion([{ fileName: 'a.zip', fileType: 'zip', data: CLEAN_ZIP }]);
    await addGithubLink(v.versionId);
    await scanVersion(deps(), v.job);
    await approve(v.versionId);
    expect((await publishVersion(deps(), { versionId: v.versionId })).outcome).toBe('published');
    const upload = await prisma.appFile.findUniqueOrThrow({ where: { id: v.fileIds[0] } });
    expect((await readPublic(upload.publicKey!)).equals(CLEAN_ZIP)).toBe(true);
  });
});
