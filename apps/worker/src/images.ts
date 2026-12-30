import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { PrismaClient } from '@itp/db';
import {
  createClamdStream,
  FILE_HEAD_BYTES,
  FILE_TAIL_BYTES,
  matchesFileType,
  type ClamdAddress,
} from '@itp/scanner';
import {
  deleteObject,
  ObjectNotFoundError,
  openObject,
  putObject,
  type S3Client,
} from '@itp/storage';
import {
  IMAGE_MAX_BYTES,
  IMAGE_TYPES,
  type ImageContentType,
  type ImageFormat,
  type ImageJobData,
  publicImageKey,
  quarantineImageKey,
} from '@itp/types';
import sharp from 'sharp';

/**
 * Post images (DECISIONS.md, Z1). The member uploads to the private quarantine bucket. Here the
 * bytes are read once into memory (at most IMAGE_MAX_BYTES), scanned by ClamAV and checked
 * against the declared format. Only then are those same bytes decoded and written again as a new
 * image: that drops every piece of metadata (EXIF location, device, owner names), applies the
 * camera's rotation and bounds the size. The public bucket only ever holds the re-encoded copy;
 * the original, which still has the metadata, is deleted once the copy is stored.
 *
 * Nothing is executed. Decoding is the one step that parses untrusted bytes, so it runs only
 * after the scan, with a pixel limit against decompression bombs, in the worker's container.
 */
export interface ImagesDeps {
  prisma: PrismaClient;
  s3: S3Client;
  buckets: { quarantine: string; public: string };
  clamd: ClamdAddress;
  clamdTimeoutMs?: number;
}

/** Longest side of the stored copy. Larger pictures are scaled down, smaller ones kept. */
export const IMAGE_MAX_SIDE = 2048;
/** A decoded image may have at most this many pixels (about 8000 × 6000). */
export const IMAGE_MAX_PIXELS = 50_000_000;

/**
 * skipped: the image is gone or no longer waiting for a scan (a repeated job changes nothing).
 * Reason codes (scan_result): a virus name, type_mismatch, empty_file, too_large, decode_failed,
 * missing_upload, storage_error, scanner_error, timeout (set by failStuckImageScans).
 */
export type ImageScanResult =
  | { status: 'ready'; width: number; height: number; bytes: number }
  | { status: 'rejected' | 'failed'; reason: string }
  | { status: 'skipped' };

class TooLargeError extends Error {}

async function readLimited(body: Readable, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) {
      body.destroy();
      throw new TooLargeError();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

/** Decodes and writes the picture again in its own format, without any metadata. */
export async function reencodeImage(
  bytes: Buffer,
  format: ImageFormat,
): Promise<{ data: Buffer; width: number; height: number }> {
  // GIF and WebP may be animated: keep every frame.
  const animated = format === 'gif' || format === 'webp';
  let image = sharp(bytes, { limitInputPixels: IMAGE_MAX_PIXELS, animated, failOn: 'error' });
  // Turn the pixels the way the camera's orientation tag says, before the tag is dropped.
  if (!animated) image = image.rotate();
  image = image.resize({
    width: IMAGE_MAX_SIDE,
    height: IMAGE_MAX_SIDE,
    fit: 'inside',
    withoutEnlargement: true,
  });
  // sharp writes no metadata unless asked to (no withMetadata/keepExif here).
  switch (format) {
    case 'jpeg':
      image = image.jpeg({ quality: 82, mozjpeg: true });
      break;
    case 'png':
      image = image.png({ compressionLevel: 9 });
      break;
    case 'webp':
      image = image.webp({ quality: 82 });
      break;
    case 'gif':
      image = image.gif();
      break;
  }
  const { data, info } = await image.toBuffer({ resolveWithObject: true });
  // For an animation, height is that of all frames stacked; pageHeight is one frame.
  return { data, width: info.width, height: info.pageHeight ?? info.height };
}

/** Clean bytes of the declared format, or why not. */
async function inspect(
  deps: Pick<ImagesDeps, 'clamd' | 'clamdTimeoutMs'>,
  bytes: Buffer,
  format: ImageFormat,
): Promise<{ ok: true } | { ok: false; status: 'rejected' | 'failed'; reason: string }> {
  if (bytes.length === 0) return { ok: false, status: 'rejected', reason: 'empty_file' };
  const clamd = createClamdStream(deps.clamd, deps.clamdTimeoutMs);
  try {
    await pipeline(Readable.from([bytes]), clamd.writable);
  } catch {
    return { ok: false, status: 'failed', reason: 'scanner_error' };
  }
  const verdict = await clamd.verdict;
  switch (verdict.kind) {
    case 'infected':
      return { ok: false, status: 'rejected', reason: verdict.signature };
    case 'encrypted':
      return { ok: false, status: 'rejected', reason: 'type_mismatch' };
    case 'limits_exceeded':
    case 'error':
      return { ok: false, status: 'failed', reason: 'scanner_error' };
    case 'clean':
      break;
  }
  const head = bytes.subarray(0, FILE_HEAD_BYTES);
  const tail = bytes.subarray(Math.max(0, bytes.length - FILE_TAIL_BYTES));
  if (!matchesFileType(format, head, tail)) {
    return { ok: false, status: 'rejected', reason: 'type_mismatch' };
  }
  return { ok: true };
}

export async function scanImage(deps: ImagesDeps, job: ImageJobData): Promise<ImageScanResult> {
  const image = await deps.prisma.postImage.findUnique({
    where: { id: job.imageId },
    select: { id: true, status: true, contentType: true },
  });
  if (!image || image.status !== 'scanning') return { status: 'skipped' };

  // Only a row still "scanning" changes: a timeout or a second job cannot be overwritten.
  const finish = async (status: 'rejected' | 'failed', reason: string, sha256?: string) => {
    await deps.prisma.postImage.updateMany({
      where: { id: image.id, status: 'scanning' },
      data: { status, scanResult: reason.slice(0, 200), sha256, processedAt: new Date() },
    });
    return { status, reason };
  };

  const format = IMAGE_TYPES[image.contentType as ImageContentType] as ImageFormat | undefined;
  if (!format) return finish('rejected', 'type_mismatch');
  const original = { bucket: deps.buckets.quarantine, key: quarantineImageKey(image.id) };

  let bytes: Buffer;
  try {
    const object = await openObject(deps.s3, original);
    if (object.size > IMAGE_MAX_BYTES) {
      object.body.destroy();
      return finish('rejected', 'too_large');
    }
    // The stored size can lie: the bytes actually read decide.
    bytes = await readLimited(object.body, IMAGE_MAX_BYTES);
  } catch (error) {
    if (error instanceof TooLargeError) return finish('rejected', 'too_large');
    return finish(
      'failed',
      error instanceof ObjectNotFoundError ? 'missing_upload' : 'storage_error',
    );
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const verdict = await inspect(deps, bytes, format);
  if (!verdict.ok) return finish(verdict.status, verdict.reason, sha256);

  let copy: Awaited<ReturnType<typeof reencodeImage>>;
  try {
    copy = await reencodeImage(bytes, format);
  } catch {
    // Not a picture the decoder accepts (broken, truncated, or too many pixels).
    return finish('rejected', 'decode_failed', sha256);
  }

  try {
    await putObject(deps.s3, {
      bucket: deps.buckets.public,
      key: publicImageKey(image.id),
      body: copy.data,
      contentType: image.contentType,
    });
  } catch {
    return finish('failed', 'storage_error', sha256);
  }

  const updated = await deps.prisma.postImage.updateMany({
    where: { id: image.id, status: 'scanning' },
    data: {
      status: 'ready',
      scanResult: null,
      sha256,
      width: copy.width,
      height: copy.height,
      bytes: copy.data.length,
      processedAt: new Date(),
    },
  });
  if (updated.count === 0) {
    // Timed out meanwhile: the copy must not stay reachable for a row that is not ready.
    await deleteObject(deps.s3, { bucket: deps.buckets.public, key: publicImageKey(image.id) });
    return { status: 'skipped' };
  }
  // The original still holds the metadata. If this delete fails, the daily clean-up retries it.
  await deleteObject(deps.s3, original).catch(() => undefined);
  return { status: 'ready', width: copy.width, height: copy.height, bytes: copy.data.length };
}

/** Images whose scan never finished (worker down, lost job) become failed after `olderThanMs`. */
export async function failStuckImageScans(
  prisma: PrismaClient,
  olderThanMs: number,
  now = new Date(),
): Promise<number> {
  const result = await prisma.postImage.updateMany({
    where: { status: 'scanning', createdAt: { lt: new Date(now.getTime() - olderThanMs) } },
    data: { status: 'failed', scanResult: 'timeout', processedAt: now },
  });
  return result.count;
}

export interface ImageCleanupResult {
  deletedImages: number;
  /** Ready images of the last day whose original was deleted again, in case the first try failed. */
  originalsChecked: number;
}

/**
 * Daily. Images uploaded but never put in a post are deleted after `olderThanMs` (a day), with
 * their objects. Kept: anything ever attached to a post (K7: deleted or hidden content waits for
 * the owner's legal advice) and rejected uploads (P15: they are evidence). For ready images it
 * also deletes originals a failed delete left in quarantine: they still hold the metadata.
 */
export async function cleanUpImages(
  deps: Pick<ImagesDeps, 'prisma' | 's3' | 'buckets'>,
  options: { olderThanMs?: number; now?: Date; batch?: number } = {},
): Promise<ImageCleanupResult> {
  const now = options.now ?? new Date();
  const before = new Date(now.getTime() - (options.olderThanMs ?? 24 * 60 * 60 * 1000));
  const batch = options.batch ?? 200;
  const result: ImageCleanupResult = { deletedImages: 0, originalsChecked: 0 };

  for (;;) {
    const abandoned = await deps.prisma.postImage.findMany({
      where: { attachedAt: null, status: { not: 'rejected' }, createdAt: { lt: before } },
      select: { id: true },
      take: batch,
    });
    if (abandoned.length === 0) break;
    for (const { id } of abandoned) {
      // Row first, files before the commit: a post taking the image meanwhile waits and then finds
      // it gone, and if a file cannot be deleted the row comes back for the next night.
      result.deletedImages += await deps.prisma.$transaction(
        async (tx) => {
          const { count } = await tx.postImage.deleteMany({
            where: { id, attachedAt: null, status: { not: 'rejected' } },
          });
          if (count === 0) return 0;
          await deleteObject(deps.s3, {
            bucket: deps.buckets.quarantine,
            key: quarantineImageKey(id),
          });
          await deleteObject(deps.s3, { bucket: deps.buckets.public, key: publicImageKey(id) });
          return count;
        },
        { timeout: 30_000 },
      );
    }
    if (abandoned.length < batch) break;
  }

  // S3 deletes are idempotent: deleting an original that is already gone costs one request.
  // Only the last day: older originals were retried on earlier nights.
  let cursor: string | undefined;
  for (;;) {
    const ready = await deps.prisma.postImage.findMany({
      where: { status: 'ready', processedAt: { gte: before } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batch,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const { id } of ready) {
      await deleteObject(deps.s3, { bucket: deps.buckets.quarantine, key: quarantineImageKey(id) });
      result.originalsChecked += 1;
    }
    if (ready.length < batch) break;
    cursor = ready[ready.length - 1]!.id;
  }
  return result;
}
