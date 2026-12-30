import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export type { S3Client } from '@aws-sdk/client-s3';

/** Everything here talks to storage through the S3 API only, so any S3-compatible store works. */
export interface StorageConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export interface ObjectRef {
  bucket: string;
  key: string;
}

export function createStorageClient(config: StorageConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    // Only add checksums when the operation requires them: browsers uploading through a
    // presigned URL cannot send the SDK's default CRC32 checksum header.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

/**
 * Presigned PUT: the browser uploads straight to the (private) bucket, never through the API.
 * With contentLength the length is part of the signature, so the store refuses a body of any
 * other size. The scan still measures the real size: this is only the first fence.
 */
export function createUploadUrl(
  client: S3Client,
  target: ObjectRef & { contentType?: string; contentLength?: number; expiresInSeconds: number },
): Promise<string> {
  return getSignedUrl(
    client,
    new PutObjectCommand({
      Bucket: target.bucket,
      Key: target.key,
      ...(target.contentType ? { ContentType: target.contentType } : {}),
      ...(target.contentLength !== undefined ? { ContentLength: target.contentLength } : {}),
    }),
    {
      expiresIn: target.expiresInSeconds,
      ...(target.contentLength !== undefined
        ? { signableHeaders: new Set(['content-length']) }
        : {}),
    },
  );
}

export class ObjectNotFoundError extends Error {
  constructor(public readonly ref: ObjectRef) {
    super('Object not found');
    this.name = 'ObjectNotFoundError';
  }
}

const isMissing = (error: unknown) => error instanceof NoSuchKey || error instanceof NotFound;

/** Size of an object, or null when it does not exist. */
export async function statObject(
  client: S3Client,
  ref: ObjectRef,
): Promise<{ size: number } | null> {
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: ref.bucket, Key: ref.key }));
    return { size: head.ContentLength ?? 0 };
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** Opens an object for reading as a stream. Throws ObjectNotFoundError when it is missing. */
export async function openObject(
  client: S3Client,
  ref: ObjectRef,
): Promise<{ body: Readable; size: number }> {
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: ref.bucket, Key: ref.key }));
    if (!(object.Body instanceof Readable)) throw new Error('Unexpected S3 response body');
    return { body: object.Body, size: object.ContentLength ?? 0 };
  } catch (error) {
    if (isMissing(error)) throw new ObjectNotFoundError(ref);
    throw error;
  }
}

export async function deleteObject(client: S3Client, ref: ObjectRef): Promise<void> {
  await client.send(new DeleteObjectCommand({ Bucket: ref.bucket, Key: ref.key }));
}

export interface ListedObject {
  key: string;
  size: number;
  lastModified: Date;
}

/** Lists a bucket's objects under `prefix`, one page (up to `pageSize` objects) at a time. */
export async function* listObjectPages(
  client: S3Client,
  bucket: string,
  prefix = '',
  pageSize = 1000,
): AsyncGenerator<ListedObject[]> {
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        MaxKeys: pageSize,
        ContinuationToken: token,
      }),
    );
    yield (page.Contents ?? []).flatMap((item) =>
      item.Key
        ? [{ key: item.Key, size: item.Size ?? 0, lastModified: item.LastModified ?? new Date(0) }]
        : [],
    );
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}

/** RFC 6266 attachment header that keeps non-ASCII (e.g. Cyrillic) file names intact. */
export function attachmentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** Presigned GET that always downloads as an attachment, never renders inline. */
export function createDownloadUrl(
  client: S3Client,
  source: ObjectRef & { fileName: string; expiresInSeconds: number },
): Promise<string> {
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: source.bucket,
      Key: source.key,
      ResponseContentDisposition: attachmentDisposition(source.fileName),
    }),
    { expiresIn: source.expiresInSeconds },
  );
}

/**
 * Presigned GET for an image shown inline in a page. The signature starts at the beginning of the
 * current window (an hour by default) and lasts two windows, so every page rendered in the same
 * window gets the same URL: browsers cache the image instead of fetching it on every view, and a
 * link is still valid for at least one window after the page was rendered.
 */
export function createImageUrl(
  client: S3Client,
  source: ObjectRef & { windowSeconds?: number; now?: Date },
): Promise<string> {
  const window = (source.windowSeconds ?? 3600) * 1000;
  const now = (source.now ?? new Date()).getTime();
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: source.bucket,
      Key: source.key,
      ResponseContentDisposition: 'inline',
      ResponseCacheControl: `private, max-age=${source.windowSeconds ?? 3600}`,
    }),
    { signingDate: new Date(Math.floor(now / window) * window), expiresIn: (2 * window) / 1000 },
  );
}

/** Uploads bytes the caller already holds (small objects such as re-encoded images). */
export async function putObject(
  client: S3Client,
  target: ObjectRef & { body: Buffer; contentType: string; cacheControl?: string },
): Promise<void> {
  await client.send(
    new PutObjectCommand({
      Bucket: target.bucket,
      Key: target.key,
      Body: target.body,
      ContentLength: target.body.length,
      ContentType: target.contentType,
      ...(target.cacheControl ? { CacheControl: target.cacheControl } : {}),
    }),
  );
}

/** Server-side copy between buckets. */
export async function copyObject(client: S3Client, from: ObjectRef, to: ObjectRef): Promise<void> {
  const copySource = `${from.bucket}/${from.key.split('/').map(encodeURIComponent).join('/')}`;
  await client.send(
    new CopyObjectCommand({ Bucket: to.bucket, Key: to.key, CopySource: copySource }),
  );
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

export function isSha256Hex(value: string): boolean {
  return SHA256_HEX.test(value);
}

export class ObjectHashMismatchError extends Error {
  constructor(
    public readonly expectedSha256: string,
    public readonly actualSha256: string,
  ) {
    super('Object bytes differ from the bytes that were verified');
    this.name = 'ObjectHashMismatchError';
  }
}

export interface PromoteResult {
  sha256: string;
  size: number;
}

/**
 * Copies an object to another bucket only if its bytes still hash to `expectedSha256`
 * (the hash recorded when the bytes were scanned).
 *
 * The object is read once into a private temporary file while hashing. If the hash differs,
 * for example because someone replaced the object through a still-valid upload link after the
 * scan, nothing is written to the target. If it matches, exactly those hashed bytes are uploaded:
 * a server-side copy is not used because it could copy a newer, unverified object.
 */
export async function promoteVerifiedObject(
  client: S3Client,
  params: { source: ObjectRef; target: ObjectRef; expectedSha256: string; tmpDir?: string },
): Promise<PromoteResult> {
  const expected = params.expectedSha256.toLowerCase();
  if (!isSha256Hex(expected)) throw new TypeError('expectedSha256 must be 64 hex characters');

  const workDir = await mkdtemp(path.join(params.tmpDir ?? os.tmpdir(), 'itp-promote-'));
  const file = path.join(workDir, 'object');
  try {
    const object = await client.send(
      new GetObjectCommand({ Bucket: params.source.bucket, Key: params.source.key }),
    );
    if (!(object.Body instanceof Readable)) throw new Error('Unexpected S3 response body');

    const hash = createHash('sha256');
    let size = 0;
    await pipeline(
      object.Body,
      new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          hash.update(chunk);
          size += chunk.length;
          callback(null, chunk);
        },
      }),
      createWriteStream(file, { mode: 0o600 }),
    );

    const actual = hash.digest('hex');
    if (actual !== expected) throw new ObjectHashMismatchError(expected, actual);

    await client.send(
      new PutObjectCommand({
        Bucket: params.target.bucket,
        Key: params.target.key,
        Body: createReadStream(file),
        ContentLength: size,
        ...(object.ContentType ? { ContentType: object.ContentType } : {}),
      }),
    );
    return { sha256: actual, size };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
