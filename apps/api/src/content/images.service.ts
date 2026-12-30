import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import type { Prisma, PrismaClient } from '@itp/db';
import { createImageUrl, createUploadUrl, deleteObject, type S3Client } from '@itp/storage';
import {
  IMAGE_MAX_BYTES,
  IMAGES_PER_POST_MAX,
  type ImageStatus,
  type ImageUploadTarget,
  type ImageView,
  PENDING_IMAGES_MAX,
  publicImageKey,
  quarantineImageKey,
} from '@itp/types';
import type { AuthContext } from '../auth/access.decorators';
import { FILE_JOBS_QUEUE, type FileJobs } from '../apps/file-jobs';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { PRISMA, S3, S3_PRESIGNER, SERVER_ENV } from '../infra/infra.module';
import { isImageContentType } from './images.dto';

const imageSelect = {
  id: true,
  ownerId: true,
  postId: true,
  status: true,
  width: true,
  height: true,
  alt: true,
  attachedAt: true,
} as const;

type ImageRow = Prisma.PostImageGetPayload<{ select: typeof imageSelect }>;
type Tx = Prisma.TransactionClient;

/** Statuses an image may have when it is put in a post: being scanned, or ready. */
const ATTACHABLE: ImageStatus[] = ['scanning', 'ready'];
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Post images (DECISIONS.md, Z1). The browser uploads to the private quarantine bucket through a
 * presigned link and reports when it is done; the worker scans the bytes and stores a re-encoded
 * copy without metadata in the public bucket. Others only ever see ready images, through
 * short-lived links to that copy.
 */
@Injectable()
export class ImagesService {
  private readonly logger = new Logger(ImagesService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(S3) private readonly s3: S3Client,
    @Inject(S3_PRESIGNER) private readonly presigner: S3Client,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
    @Inject(FILE_JOBS_QUEUE) private readonly jobs: FileJobs,
    private readonly limiter: RateLimiter,
  ) {}

  /** POST /images/upload-url */
  async uploadUrl(
    auth: AuthContext,
    input: { contentType: string; size: number },
  ): Promise<ImageUploadTarget> {
    if (!isImageContentType(input.contentType)) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'IMAGE_TYPE_NOT_ALLOWED');
    }
    if (input.size > IMAGE_MAX_BYTES) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'IMAGE_TOO_LARGE', {
        maxBytes: IMAGE_MAX_BYTES,
      });
    }
    await this.limiter.consume(`image:user:${auth.userId}`, 30, 60 * 60);
    // Uploads that never reach a post are deleted after a day; until then they are capped.
    const pending = await this.prisma.postImage.count({
      where: {
        ownerId: auth.userId,
        attachedAt: null,
        status: { not: 'rejected' },
        createdAt: { gt: new Date(Date.now() - DAY_MS) },
      },
    });
    if (pending >= PENDING_IMAGES_MAX) {
      throw new AppException(HttpStatus.CONFLICT, 'TOO_MANY_PENDING_IMAGES', {
        max: PENDING_IMAGES_MAX,
      });
    }

    const id = randomUUID();
    const row = await this.prisma.postImage.create({
      data: { id, ownerId: auth.userId, contentType: input.contentType, size: input.size },
      select: imageSelect,
    });
    const expiresIn = this.env.UPLOAD_URL_TTL_SECONDS;
    const uploadUrl = await createUploadUrl(this.presigner, {
      bucket: this.env.S3_BUCKET_QUARANTINE,
      key: quarantineImageKey(id),
      contentType: input.contentType,
      contentLength: input.size,
      expiresInSeconds: expiresIn,
    });
    return {
      image: await this.toView(row),
      method: 'PUT',
      uploadUrl,
      headers: { 'Content-Type': input.contentType },
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
  }

  /** POST /images/{id}/complete: the upload is done, scan it. Repeating it changes nothing. */
  async complete(id: string, auth: AuthContext): Promise<ImageView> {
    const row = await this.owned(id, auth.userId);
    if (row.status === 'uploading') {
      const moved = await this.prisma.postImage.updateMany({
        where: { id, status: 'uploading' },
        data: { status: 'scanning' },
      });
      if (moved.count === 1) await this.jobs.scanImage({ imageId: id });
    }
    return this.get(id, auth);
  }

  /** GET /images/{id}: the owner follows the scan from the editor. */
  async get(id: string, auth: AuthContext): Promise<ImageView> {
    return this.toView(await this.owned(id, auth.userId));
  }

  /**
   * DELETE /images/{id}: only an upload never put in a post (K7 keeps the others). While it is
   * still uploading, its link works and the file may yet arrive with its EXIF location. The row
   * then stays for the daily clean-up, which deletes both: without it nothing would find the file.
   */
  async remove(id: string, auth: AuthContext): Promise<void> {
    const row = await this.owned(id, auth.userId);
    if (row.attachedAt || row.status === 'rejected') {
      throw new AppException(HttpStatus.CONFLICT, 'IMAGE_NOT_EDITABLE');
    }
    if (row.status !== 'uploading') {
      const deleted = await this.prisma.postImage.deleteMany({ where: { id, attachedAt: null } });
      if (deleted.count === 0) throw new AppException(HttpStatus.CONFLICT, 'IMAGE_NOT_EDITABLE');
    }
    for (const ref of [
      { bucket: this.env.S3_BUCKET_QUARANTINE, key: quarantineImageKey(id) },
      { bucket: this.env.S3_BUCKET_PUBLIC, key: publicImageKey(id) },
    ]) {
      await deleteObject(this.s3, ref).catch((error: Error) =>
        this.logger.warn(`could not delete ${ref.key}: ${error.message}`),
      );
    }
  }

  /**
   * Makes `items` the post's images, in this order (inside the post's transaction). Each must be
   * the author's own, scanning or ready, and not in another post. Images taken out of the post
   * stay stored (K7): they only lose their place.
   */
  async setPostImages(
    tx: Tx,
    authorId: string,
    postId: string,
    items: { id: string; alt?: string }[],
  ): Promise<void> {
    const ids = items.map((i) => i.id);
    if (ids.length > IMAGES_PER_POST_MAX) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'TOO_MANY_IMAGES', {
        max: IMAGES_PER_POST_MAX,
      });
    }
    if (new Set(ids).size !== ids.length) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'IMAGE_NOT_USABLE');
    }
    // Free every place first: the database allows each (post, position) only once.
    await tx.postImage.updateMany({ where: { postId }, data: { postId: null, position: 0 } });
    // The conditions are part of each update, so of two posts taking the same image at once only
    // one succeeds. Always in id order: two such transactions then cannot block each other.
    const places = items.map((item, position) => ({ ...item, position }));
    places.sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const { id, alt, position } of places) {
      const taken = await tx.postImage.updateMany({
        where: { id, ownerId: authorId, status: { in: ATTACHABLE }, postId: null },
        data: { postId, position, alt: alt ?? '' },
      });
      if (taken.count !== 1) throw new AppException(HttpStatus.BAD_REQUEST, 'IMAGE_NOT_USABLE');
    }
    if (ids.length > 0) {
      await tx.postImage.updateMany({
        where: { id: { in: ids }, attachedAt: null },
        data: { attachedAt: new Date() },
      });
    }
  }

  /**
   * Images of these posts, in order. Everyone sees ready ones; with `ownerId`, that member also
   * sees their own that are still being scanned or were refused (only on their post's page).
   */
  async forPosts(postIds: string[], ownerId?: string): Promise<Map<string, ImageView[]>> {
    const map = new Map<string, ImageView[]>();
    if (postIds.length === 0) return map;
    const rows = await this.prisma.postImage.findMany({
      where: {
        postId: { in: postIds },
        ...(ownerId ? { OR: [{ status: 'ready' }, { ownerId }] } : { status: 'ready' }),
      },
      select: imageSelect,
      orderBy: [{ postId: 'asc' }, { position: 'asc' }],
    });
    for (const row of rows) {
      const list = map.get(row.postId!) ?? [];
      list.push(await this.toView(row));
      map.set(row.postId!, list);
    }
    return map;
  }

  private async owned(id: string, ownerId: string): Promise<ImageRow> {
    const row = await this.prisma.postImage.findUnique({ where: { id }, select: imageSelect });
    // Someone else's image answers like a missing one: ids say nothing about other members.
    if (!row || row.ownerId !== ownerId) {
      throw new AppException(HttpStatus.NOT_FOUND, 'IMAGE_NOT_FOUND');
    }
    return row;
  }

  private async toView(row: ImageRow): Promise<ImageView> {
    const ready = row.status === 'ready';
    return {
      id: row.id,
      status: row.status,
      url: ready
        ? await createImageUrl(this.presigner, {
            bucket: this.env.S3_BUCKET_PUBLIC,
            key: publicImageKey(row.id),
          })
        : null,
      width: ready ? row.width : null,
      height: ready ? row.height : null,
      alt: row.alt,
    };
  }
}
