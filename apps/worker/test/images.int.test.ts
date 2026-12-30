/**
 * Post images (DECISIONS.md, Z1) against real PostgreSQL, SeaweedFS and ClamAV: a clean picture
 * is published only as a re-encoded copy without its metadata (EXIF location); a virus, a
 * renamed file or a broken picture never reaches the public bucket.
 */
import { randomUUID } from 'node:crypto';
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
import { publicImageKey, quarantineImageKey } from '@itp/types';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  cleanUpImages,
  failStuckImageScans,
  IMAGE_MAX_SIDE,
  type ImagesDeps,
  scanImage,
} from '../src/images';
import { EICAR } from './support/zip';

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
const buckets = { quarantine: `itp-itest-${run}-q`, public: `itp-itest-${run}-p` };
const deps: ImagesDeps = {
  prisma,
  s3,
  buckets,
  clamd: { host: env.CLAMAV_HOST, port: env.CLAMAV_PORT },
};
let ownerId: string;

async function keys(bucket: string): Promise<string[]> {
  const listed = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
  return (listed.Contents ?? []).map((o) => o.Key!);
}

async function readPublic(id: string): Promise<Buffer> {
  const res = await s3.send(
    new GetObjectCommand({ Bucket: buckets.public, Key: publicImageKey(id) }),
  );
  return Buffer.from(await res.Body!.transformToByteArray());
}

/** An image row in "scanning" with these bytes in quarantine, as POST /images/{id}/complete leaves it. */
async function uploaded(
  data: Buffer | null,
  contentType = 'image/jpeg',
  extra: { createdAt?: Date; status?: 'uploading' | 'scanning' | 'rejected'; postId?: string } = {},
) {
  const image = await prisma.postImage.create({
    data: {
      ownerId,
      contentType,
      size: data?.length || 1,
      status: extra.status ?? 'scanning',
      ...(extra.createdAt ? { createdAt: extra.createdAt } : {}),
      ...(extra.postId ? { postId: extra.postId, attachedAt: new Date() } : {}),
    },
  });
  if (data) {
    await s3.send(
      new PutObjectCommand({
        Bucket: buckets.quarantine,
        Key: quarantineImageKey(image.id),
        Body: data,
      }),
    );
  }
  return image.id;
}

/**
 * A 40×20 JPEG photo "taken" with the phone turned (orientation 6: show it turned 90°), with a
 * GPS position and an owner's name in its EXIF, as phones write them.
 */
async function phonePhoto(): Promise<Buffer> {
  return sharp({ create: { width: 40, height: 20, channels: 3, background: '#3366e0' } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD0: { Artist: 'Bat Dorj', Copyright: 'Bat Dorj' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '47/1 55/1 0/1', GPSLongitudeRef: 'E' },
    })
    .toBuffer();
}

beforeAll(async () => {
  await s3.send(new CreateBucketCommand({ Bucket: buckets.quarantine }));
  await s3.send(new CreateBucketCommand({ Bucket: buckets.public }));
  const owner = await prisma.user.create({
    data: {
      email: `img-${run}@example.com`,
      username: `img_${run}`,
      passwordHash: 'not-used',
      emailVerifiedAt: new Date(),
    },
  });
  ownerId = owner.id;
});

afterAll(async () => {
  for (const bucket of Object.values(buckets)) {
    for (const key of await keys(bucket)) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    }
    await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
  }
  await prisma.$disconnect();
});

describe('scanImage', () => {
  it('publishes a clean photo only as a copy without location or names, turned upright', async () => {
    const photo = await phonePhoto();
    const before = await sharp(photo).metadata();
    expect(before.exif?.toString('latin1')).toContain('Bat Dorj');
    expect(before.orientation).toBe(6);

    const id = await uploaded(photo);
    const result = await scanImage(deps, { imageId: id });
    expect(result).toMatchObject({ status: 'ready', width: 20, height: 40 });

    const copy = await readPublic(id);
    const after = await sharp(copy).metadata();
    expect(after.format).toBe('jpeg');
    expect(after.exif).toBeUndefined();
    expect(after.orientation).toBeUndefined();
    expect(copy.toString('latin1')).not.toContain('Bat Dorj');
    // The pixels were turned, so the picture shows upright without the tag.
    expect([after.width, after.height]).toEqual([20, 40]);

    const row = await prisma.postImage.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: 'ready', width: 20, height: 40, bytes: copy.length });
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
    // The original, which still holds the metadata, is gone.
    expect(await keys(buckets.quarantine)).not.toContain(quarantineImageKey(id));
  });

  it('scales a large picture down to the longest side limit', async () => {
    const big = await sharp({
      create: { width: 3000, height: 1000, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer();
    const id = await uploaded(big, 'image/png');
    expect(await scanImage(deps, { imageId: id })).toMatchObject({
      status: 'ready',
      width: IMAGE_MAX_SIDE,
      height: 683,
    });
    expect((await sharp(await readPublic(id)).metadata()).format).toBe('png');
  });

  it('keeps WebP and GIF in their own format', async () => {
    const base = sharp({ create: { width: 8, height: 8, channels: 4, background: '#000000' } });
    const webp = await uploaded(await base.clone().webp().toBuffer(), 'image/webp');
    const gif = await uploaded(await base.clone().gif().toBuffer(), 'image/gif');
    expect(await scanImage(deps, { imageId: webp })).toMatchObject({ status: 'ready' });
    expect(await scanImage(deps, { imageId: gif })).toMatchObject({ status: 'ready' });
    expect((await sharp(await readPublic(webp)).metadata()).format).toBe('webp');
    expect((await sharp(await readPublic(gif)).metadata()).format).toBe('gif');
  });

  it('rejects the EICAR test virus and never publishes it', async () => {
    const id = await uploaded(EICAR, 'image/png');
    const result = await scanImage(deps, { imageId: id });
    expect(result).toMatchObject({ status: 'rejected' });
    expect((result as { reason: string }).reason).toMatch(/eicar/i);
    expect(await keys(buckets.public)).not.toContain(publicImageKey(id));
    // Kept in quarantine as evidence (P15).
    expect(await keys(buckets.quarantine)).toContain(quarantineImageKey(id));
  });

  it('rejects a file whose bytes are not the declared format', async () => {
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
    })
      .png()
      .toBuffer();
    const id = await uploaded(png, 'image/jpeg');
    expect(await scanImage(deps, { imageId: id })).toEqual({
      status: 'rejected',
      reason: 'type_mismatch',
    });
    expect(await keys(buckets.public)).not.toContain(publicImageKey(id));
  });

  it('rejects a broken picture that only starts like a JPEG', async () => {
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
    const id = await uploaded(broken);
    expect(await scanImage(deps, { imageId: id })).toEqual({
      status: 'rejected',
      reason: 'decode_failed',
    });
    expect(await keys(buckets.public)).not.toContain(publicImageKey(id));
  });

  it('fails, without publishing, when the upload never arrived; repeats change nothing', async () => {
    const id = await uploaded(null);
    expect(await scanImage(deps, { imageId: id })).toEqual({
      status: 'failed',
      reason: 'missing_upload',
    });
    expect(await scanImage(deps, { imageId: id })).toEqual({ status: 'skipped' });
    expect(await scanImage(deps, { imageId: randomUUID() })).toEqual({ status: 'skipped' });
  });
});

describe('image maintenance', () => {
  it('fails scans that never finished', async () => {
    const old = await uploaded(null, 'image/png', {
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    });
    const fresh = await uploaded(null, 'image/png');
    expect(await failStuckImageScans(prisma, 60 * 60 * 1000)).toBeGreaterThanOrEqual(1);
    expect((await prisma.postImage.findUniqueOrThrow({ where: { id: old } })).status).toBe(
      'failed',
    );
    expect((await prisma.postImage.findUniqueOrThrow({ where: { id: fresh } })).status).toBe(
      'scanning',
    );
  });

  it('deletes day-old images never put in a post, and keeps everything else', async () => {
    const dayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    const post = await prisma.post.create({
      data: { authorId: ownerId, type: 'blog', title: 'Зурагтай нийтлэл', body: 'Текст' },
    });
    const abandoned = await uploaded(Buffer.from('x'), 'image/png', {
      createdAt: dayAgo,
      status: 'uploading',
    });
    const attached = await uploaded(Buffer.from('x'), 'image/png', {
      createdAt: dayAgo,
      status: 'uploading',
      postId: post.id,
    });
    const rejected = await uploaded(Buffer.from('x'), 'image/png', {
      createdAt: dayAgo,
      status: 'rejected',
    });
    const recent = await uploaded(Buffer.from('x'), 'image/png', { status: 'uploading' });

    const result = await cleanUpImages(deps);
    expect(result.deletedImages).toBeGreaterThanOrEqual(1);
    const left = await prisma.postImage.findMany({
      where: { id: { in: [abandoned, attached, rejected, recent] } },
      select: { id: true },
    });
    expect(left.map((r) => r.id).sort()).toEqual([attached, rejected, recent].sort());
    const quarantine = await keys(buckets.quarantine);
    expect(quarantine).not.toContain(quarantineImageKey(abandoned));
    expect(quarantine).toContain(quarantineImageKey(attached));
    expect(quarantine).toContain(quarantineImageKey(rejected));
  });

  it('never deletes the file of a picture put in a post during the clean-up', async () => {
    const post = await prisma.post.create({
      data: { authorId: ownerId, type: 'blog', title: 'Зэрэг хавсаргасан', body: 'Текст' },
    });
    const id = await uploaded(Buffer.from('x'), 'image/png', {
      createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    // The author publishes at the moment the first file is being deleted.
    let attach: Promise<{ count: number }> | undefined;
    const racing = new Proxy(s3, {
      get(target, property) {
        if (property !== 'send') return Reflect.get(target, property, target);
        return async (command: DeleteObjectCommand) => {
          if (!attach && command.input.Key === quarantineImageKey(id)) {
            attach = prisma.postImage
              .updateMany({ where: { id }, data: { postId: post.id, attachedAt: new Date() } })
              .then((r) => r);
            await new Promise((resolve) => setTimeout(resolve, 300));
          }
          return target.send(command);
        };
      },
    });
    await cleanUpImages({ ...deps, s3: racing });
    expect(attach).toBeDefined();
    const attached = (await attach!).count === 1;
    const stored = (await keys(buckets.quarantine)).includes(quarantineImageKey(id));
    expect(stored).toBe(attached);
  });
});
