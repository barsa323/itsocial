/**
 * The daily clean-ups (step 6) against real PostgreSQL and SeaweedFS: old read notifications
 * (owner's decision M2) and public copies nobody can reach any more (M5).
 */
import { randomUUID } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { loadServerEnv } from '@itp/config';
import { createPrismaClient } from '@itp/db';
import { createStorageClient } from '@itp/storage';
import { publicFileKey, quarantineKey } from '@itp/types';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { deleteOldNotifications, deleteUnreachablePublicCopies } from '../src/cleanup';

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
const publicBucket = `itp-ctest-${run}-p`;
const DAY = 24 * 60 * 60 * 1000;

let userId: string;
let counter = 0;

async function listKeys(): Promise<string[]> {
  const listed = await s3.send(new ListObjectsV2Command({ Bucket: publicBucket }));
  return (listed.Contents ?? []).map((o) => o.Key!).sort();
}

beforeAll(async () => {
  await s3.send(new CreateBucketCommand({ Bucket: publicBucket }));
  const user = await prisma.user.create({
    data: {
      email: `cleanup-${run}@example.com`,
      username: `cleanup_${run}`,
      passwordHash: 'not-used',
      emailVerifiedAt: new Date(),
    },
  });
  userId = user.id;
});

afterAll(async () => {
  for (const key of await listKeys()) {
    await s3.send(new DeleteObjectCommand({ Bucket: publicBucket, Key: key }));
  }
  await s3.send(new DeleteBucketCommand({ Bucket: publicBucket }));
  await prisma.$disconnect();
});

describe('notification retention', () => {
  it('deletes only notifications read more than the retention period ago', async () => {
    const now = new Date();
    const make = (readDaysAgo: number | null, createdDaysAgo: number) =>
      prisma.notification.create({
        data: {
          userId,
          kind: 'user_followed',
          targetType: 'user',
          targetId: userId,
          createdAt: new Date(now.getTime() - createdDaysAgo * DAY),
          readAt: readDaysAgo === null ? null : new Date(now.getTime() - readDaysAgo * DAY),
        },
      });
    const oldRead = await make(91, 120);
    const recentlyRead = await make(89, 120);
    const oldUnread = await make(null, 400);
    const fresh = await make(0, 1);

    expect(await deleteOldNotifications(prisma, 90, now)).toBe(1);
    const left = await prisma.notification.findMany({ where: { userId }, select: { id: true } });
    expect(left.map((n) => n.id).sort()).toEqual([recentlyRead.id, oldUnread.id, fresh.id].sort());
    expect(left.map((n) => n.id)).not.toContain(oldRead.id);
  });
});

describe('public copy clean-up', () => {
  /** A file row of a version in `state`, optionally holding its live public key. */
  async function fileIn(
    state: 'published' | 'taken_down' | 'rejected' | 'in_review',
    live: boolean,
  ) {
    counter += 1;
    const app = await prisma.app.create({
      data: {
        ownerId: userId,
        slug: `cleanup-${run}-${counter}`,
        name: `Цэвэрлэгээ ${counter}`,
        summary: 'Цэвэрлэгээний тест',
        category: 'utilities',
      },
    });
    const version = await prisma.appVersion.create({
      data: {
        appId: app.id,
        version: '1.0.0',
        scanStatus: state,
        // The schema's own rules: these states carry a publish date or a rejection reason.
        publishedAt: state === 'published' || state === 'taken_down' ? new Date() : null,
        rejectCode: state === 'rejected' ? 'file_changed' : null,
      },
    });
    const id = randomUUID();
    await prisma.appFile.create({
      data: {
        id,
        versionId: version.id,
        storageKey: quarantineKey(version.id, id),
        fileName: 'tool.zip',
        fileType: 'zip',
        size: 1n,
        platform: 'windows',
        scanStatus: 'clean',
        sha256: 'a'.repeat(64),
        publicKey: live ? publicFileKey(id) : null,
      },
    });
    await s3.send(
      new PutObjectCommand({ Bucket: publicBucket, Key: publicFileKey(id), Body: 'x' }),
    );
    return publicFileKey(id);
  }

  it('removes copies of taken-down, rejected or deleted files and keeps everything else', async () => {
    const live = await fileIn('published', true);
    const takenDown = await fileIn('taken_down', false);
    const rejected = await fileIn('rejected', false);
    // Approved and being copied right now: the key is not recorded yet, but it is not a leftover.
    const publishing = await fileIn('in_review', false);
    const orphan = publicFileKey(randomUUID());
    await s3.send(new PutObjectCommand({ Bucket: publicBucket, Key: orphan, Body: 'x' }));
    const foreign = 'other/readme.txt';
    await s3.send(new PutObjectCommand({ Bucket: publicBucket, Key: foreign, Body: 'x' }));

    // Everything was written just now: a fresh object may belong to a publish in progress.
    expect(
      await deleteUnreachablePublicCopies({ prisma, s3, publicBucket }, { pageSize: 2 }),
    ).toEqual({ checked: 0, deleted: 0 });

    const later = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const result = await deleteUnreachablePublicCopies(
      { prisma, s3, publicBucket },
      { now: later, pageSize: 2 },
    );
    expect(result).toEqual({ checked: 5, deleted: 3 });
    const left = await listKeys();
    expect(left).toEqual([foreign, live, publishing].sort());
    for (const gone of [takenDown, rejected, orphan]) expect(left).not.toContain(gone);
  });
});
