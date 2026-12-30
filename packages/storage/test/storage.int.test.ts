/**
 * Integration tests against a real S3-compatible store (SeaweedFS from docker compose).
 * Run with `pnpm test:integration` after `pnpm infra:up`. They fail, not skip, when storage is down.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { loadServerEnv } from '@itp/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  copyObject,
  createDownloadUrl,
  createStorageClient,
  createUploadUrl,
  deleteObject,
  listObjectPages,
  ObjectHashMismatchError,
  ObjectNotFoundError,
  openObject,
  promoteVerifiedObject,
  statObject,
} from '../src/index';

const env = loadServerEnv();
const client: S3Client = createStorageClient({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
});

const run = randomUUID().slice(0, 8);
const quarantine = `itp-test-${run}-q`;
const published = `itp-test-${run}-p`;

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

async function readObject(bucket: string, key: string): Promise<Buffer> {
  const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return Buffer.from(await res.Body!.transformToByteArray());
}

async function putViaPresignedUrl(key: string, body: Buffer): Promise<Response> {
  const url = await createUploadUrl(client, { bucket: quarantine, key, expiresInSeconds: 60 });
  return fetch(url, { method: 'PUT', body });
}

async function emptyAndDelete(bucket: string) {
  const listed = await client.send(new ListObjectsV2Command({ Bucket: bucket }));
  for (const item of listed.Contents ?? []) {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: item.Key! }));
  }
  await client.send(new DeleteBucketCommand({ Bucket: bucket }));
}

beforeAll(async () => {
  await client.send(new CreateBucketCommand({ Bucket: quarantine }));
  await client.send(new CreateBucketCommand({ Bucket: published }));
});

afterAll(async () => {
  await emptyAndDelete(quarantine);
  await emptyAndDelete(published);
});

describe('S3 storage (integration)', () => {
  it('uploads through a presigned PUT and downloads through a presigned GET', async () => {
    const body = randomBytes(256 * 1024);
    const key = 'uploads/апп файл.zip';

    const put = await putViaPresignedUrl(key, body);
    expect(put.status).toBe(200);

    const url = await createDownloadUrl(client, {
      bucket: quarantine,
      key,
      fileName: 'апп файл.zip',
      expiresInSeconds: 60,
    });
    const get = await fetch(url);
    expect(get.status).toBe(200);
    expect(get.headers.get('content-disposition')).toContain('attachment');
    expect(sha256(Buffer.from(await get.arrayBuffer()))).toBe(sha256(body));
  });

  it('rejects a presigned GET after it expires', async () => {
    const key = 'uploads/expiring.bin';
    expect((await putViaPresignedUrl(key, randomBytes(16))).status).toBe(200);

    const url = await createDownloadUrl(client, {
      bucket: quarantine,
      key,
      fileName: 'expiring.bin',
      expiresInSeconds: 1,
    });
    await new Promise((r) => setTimeout(r, 2500));
    const res = await fetch(url);
    expect(res.status).toBe(403);
  });

  it('refuses unsigned access to a private bucket', async () => {
    const key = 'uploads/private.bin';
    expect((await putViaPresignedUrl(key, randomBytes(16))).status).toBe(200);
    const res = await fetch(`${env.S3_ENDPOINT}/${quarantine}/${key}`);
    expect(res.status).toBe(403);
  });

  it('copies an object between buckets on the server', async () => {
    const body = randomBytes(64 * 1024);
    await client.send(new PutObjectCommand({ Bucket: quarantine, Key: 'a/copy.bin', Body: body }));

    await copyObject(
      client,
      { bucket: quarantine, key: 'a/copy.bin' },
      { bucket: published, key: 'b/copy.bin' },
    );

    expect(sha256(await readObject(published, 'b/copy.bin'))).toBe(sha256(body));
  });

  it('promotes exactly the bytes whose hash was recorded at scan time', async () => {
    const body = randomBytes(512 * 1024);
    const key = 'uploads/clean.zip';
    expect((await putViaPresignedUrl(key, body)).status).toBe(200);
    const scannedHash = sha256(await readObject(quarantine, key));

    const result = await promoteVerifiedObject(client, {
      source: { bucket: quarantine, key },
      target: { bucket: published, key: 'public/clean.zip' },
      expectedSha256: scannedHash,
    });

    expect(result).toEqual({ sha256: sha256(body), size: body.length });
    expect(sha256(await readObject(published, 'public/clean.zip'))).toBe(scannedHash);
  });

  it('refuses to promote an object replaced after the scan, and writes nothing public', async () => {
    const original = randomBytes(128 * 1024);
    const replacement = randomBytes(128 * 1024);
    const key = 'uploads/swapped.zip';

    expect((await putViaPresignedUrl(key, original)).status).toBe(200);
    const scannedHash = sha256(await readObject(quarantine, key));

    // The upload link is still valid, so the bytes are replaced after the scan.
    expect((await putViaPresignedUrl(key, replacement)).status).toBe(200);

    const attempt = promoteVerifiedObject(client, {
      source: { bucket: quarantine, key },
      target: { bucket: published, key: 'public/swapped.zip' },
      expectedSha256: scannedHash,
    });
    await expect(attempt).rejects.toBeInstanceOf(ObjectHashMismatchError);
    await expect(attempt).rejects.toMatchObject({
      expectedSha256: scannedHash,
      actualSha256: sha256(replacement),
    });

    await expect(
      client.send(new HeadObjectCommand({ Bucket: published, Key: 'public/swapped.zip' })),
    ).rejects.toMatchObject({ $metadata: { httpStatusCode: 404 } });
  });

  it('refuses an upload whose size differs from the signed length', async () => {
    const key = 'uploads/sized.bin';
    const url = await createUploadUrl(client, {
      bucket: quarantine,
      key,
      contentLength: 10,
      expiresInSeconds: 60,
    });
    expect(url).toMatch(/X-Amz-SignedHeaders=[^&]*content-length/);
    const tooBig = await fetch(url, { method: 'PUT', body: Buffer.alloc(11, 1) });
    expect(tooBig.ok).toBe(false);
    expect(await statObject(client, { bucket: quarantine, key })).toBeNull();

    const exact = await fetch(url, { method: 'PUT', body: Buffer.alloc(10, 1) });
    expect(exact.status).toBe(200);
    expect(await statObject(client, { bucket: quarantine, key })).toEqual({ size: 10 });
  });

  it('streams, stats and deletes objects, and reports missing ones', async () => {
    const key = 'uploads/stream.bin';
    const body = randomBytes(70_000);
    await client.send(new PutObjectCommand({ Bucket: quarantine, Key: key, Body: body }));
    const opened = await openObject(client, { bucket: quarantine, key });
    const chunks: Buffer[] = [];
    for await (const chunk of opened.body) chunks.push(chunk as Buffer);
    expect(opened.size).toBe(body.length);
    expect(Buffer.concat(chunks).equals(body)).toBe(true);

    await deleteObject(client, { bucket: quarantine, key });
    expect(await statObject(client, { bucket: quarantine, key })).toBeNull();
    await expect(openObject(client, { bucket: quarantine, key })).rejects.toBeInstanceOf(
      ObjectNotFoundError,
    );
  });

  it('lists objects under a prefix page by page', async () => {
    const keys = ['listed/a', 'listed/b', 'listed/c'];
    for (const key of [...keys, 'other/d']) {
      await client.send(new PutObjectCommand({ Bucket: quarantine, Key: key, Body: 'x' }));
    }
    const pages: string[][] = [];
    for await (const page of listObjectPages(client, quarantine, 'listed/', 2)) {
      pages.push(page.map((item) => item.key));
      for (const item of page) expect(item.lastModified.getTime()).toBeGreaterThan(0);
    }
    expect(pages.map((page) => page.length)).toEqual([2, 1]);
    expect(pages.flat().sort()).toEqual(keys);
    for (const key of [...keys, 'other/d']) await deleteObject(client, { bucket: quarantine, key });
  });
});
