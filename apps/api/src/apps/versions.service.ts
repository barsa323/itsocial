import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import { isUniqueViolation, type Prisma, type PrismaClient } from '@itp/db';
import { createUploadUrl, deleteObject, type S3Client, statObject } from '@itp/storage';
import {
  type AppVersionView,
  type FilePlatform,
  parseGithubLink,
  quarantineKey,
  UNFINISHED_VERSION_STATUSES,
  type UploadTarget,
} from '@itp/types';
import type { AuthContext } from '../auth/access.decorators';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { PRISMA, S3, S3_PRESIGNER, SERVER_ENV } from '../infra/infra.module';
import { appOwnerSelect, type AppRow, toVersionView } from './app-views';
import type { CreateVersionDto, GithubLinkDto, UploadUrlDto } from './apps.dto';
import { versionSelect } from './apps.service';
import { FILE_JOBS_QUEUE, type FileJobs } from './file-jobs';

/** The type is the longest allowed extension the name ends with, compared without case. */
export function detectFileType(fileName: string, allowed: readonly string[]): string | null {
  const lower = fileName.toLowerCase();
  const matches = allowed.filter((type) => lower.endsWith(`.${type.toLowerCase()}`));
  return matches.sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * Keeps only the last path segment and removes control characters and characters that are
 * unsafe in a download name. The name is only shown and offered as the download name; the
 * stored object key never contains it.
 */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? '';
  return [...base]
    .filter((char) => char.charCodeAt(0) >= 0x20 && char.charCodeAt(0) !== 0x7f)
    .join('')
    .replace(/["<>:|?*]/g, '')
    .trim()
    .slice(0, 200);
}

/** Locks the version row for this transaction and says whether it is still a draft. */
async function lockDraft(tx: Prisma.TransactionClient, versionId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ scan_status: string }[]>`
    SELECT scan_status::text FROM app_versions WHERE id = ${versionId}::uuid FOR UPDATE`;
  return rows[0]?.scan_status === 'draft';
}

@Injectable()
export class VersionsService {
  private readonly logger = new Logger(VersionsService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(S3) private readonly s3: S3Client,
    @Inject(S3_PRESIGNER) private readonly presigner: S3Client,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
    @Inject(FILE_JOBS_QUEUE) private readonly jobs: FileJobs,
    private readonly limiter: RateLimiter,
  ) {}

  private async ownedApp(appId: string, userId: string) {
    const app = await this.prisma.app.findUnique({
      where: { id: appId },
      select: { id: true, ownerId: true, status: true },
    });
    if (!app || app.status === 'removed')
      throw new AppException(HttpStatus.NOT_FOUND, 'APP_NOT_FOUND');
    if (app.ownerId !== userId) throw new AppException(HttpStatus.FORBIDDEN, 'NOT_APP_OWNER');
    return app;
  }

  /** The version with its app, checked to belong to the caller. */
  private async ownedVersion(versionId: string, userId: string) {
    const version = await this.prisma.appVersion.findUnique({
      where: { id: versionId },
      select: {
        ...versionSelect,
        app: {
          select: {
            id: true,
            slug: true,
            name: true,
            summary: true,
            category: true,
            status: true,
            publishedAt: true,
            ownerId: true,
            owner: { select: appOwnerSelect },
          },
        },
      },
    });
    if (!version || version.app.status === 'removed') {
      throw new AppException(HttpStatus.NOT_FOUND, 'VERSION_NOT_FOUND');
    }
    if (version.app.ownerId !== userId)
      throw new AppException(HttpStatus.FORBIDDEN, 'NOT_APP_OWNER');
    return version;
  }

  private async view(versionId: string, userId: string): Promise<AppVersionView> {
    const version = await this.ownedVersion(versionId, userId);
    return toVersionView(version, version.app as AppRow, true);
  }

  /** POST /apps/{id}/versions. One unfinished version per app at a time. */
  async create(appId: string, auth: AuthContext, dto: CreateVersionDto): Promise<AppVersionView> {
    await this.ownedApp(appId, auth.userId);
    const unfinished = await this.prisma.appVersion.count({
      where: { appId, scanStatus: { in: [...UNFINISHED_VERSION_STATUSES] } },
    });
    if (unfinished > 0) throw new AppException(HttpStatus.CONFLICT, 'VERSION_IN_PROGRESS');
    let id: string;
    try {
      ({ id } = await this.prisma.appVersion.create({
        data: { appId, version: dto.version, changelog: dto.changelog ?? '' },
        select: { id: true },
      }));
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Either the number is used, or another request just created an unfinished version.
        const taken = await this.prisma.appVersion.count({
          where: { appId, version: dto.version },
        });
        throw new AppException(
          HttpStatus.CONFLICT,
          taken > 0 ? 'VERSION_EXISTS' : 'VERSION_IN_PROGRESS',
          {},
          { cause: error },
        );
      }
      throw error;
    }
    return this.view(id, auth.userId);
  }

  /**
   * POST /versions/{id}/upload-url. Only a draft takes files. The link is a presigned PUT to
   * the private quarantine bucket, signed for exactly the declared size; a new file for the
   * same platform replaces the old one.
   */
  async uploadUrl(versionId: string, auth: AuthContext, dto: UploadUrlDto): Promise<UploadTarget> {
    await this.limiter.consume(`upload:${auth.userId}`, 30, 600);
    const version = await this.ownedVersion(versionId, auth.userId);
    if (version.scanStatus !== 'draft') {
      throw new AppException(HttpStatus.CONFLICT, 'VERSION_NOT_EDITABLE');
    }
    const fileName = cleanFileName(dto.fileName);
    const fileType = detectFileType(fileName, this.env.ALLOWED_FILE_TYPES);
    if (!fileType || fileName.length <= fileType.length + 1) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'FILE_TYPE_NOT_ALLOWED', {
        allowed: this.env.ALLOWED_FILE_TYPES,
      });
    }
    if (dto.size > this.env.MAX_UPLOAD_BYTES) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'FILE_TOO_LARGE', {
        maxBytes: this.env.MAX_UPLOAD_BYTES,
      });
    }

    const fileId = randomUUID();
    const key = quarantineKey(version.id, fileId);
    await this.putFile(version.id, dto.platform, {
      id: fileId,
      storageKey: key,
      fileName,
      fileType,
      size: BigInt(dto.size),
    });

    const expiresIn = this.env.UPLOAD_URL_TTL_SECONDS;
    const contentType = 'application/octet-stream';
    const uploadUrl = await createUploadUrl(this.presigner, {
      bucket: this.env.S3_BUCKET_QUARANTINE,
      key,
      contentType,
      contentLength: dto.size,
      expiresInSeconds: expiresIn,
    });
    return {
      fileId,
      method: 'PUT',
      uploadUrl,
      headers: { 'Content-Type': contentType },
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
  }

  /**
   * POST /versions/{id}/github-link: instead of an upload, a GitHub project or release. People
   * open it and judge it themselves. This site never fetches it, so it stays "not_scanned"
   * (DECISIONS GH1-GH4).
   */
  async githubLink(
    versionId: string,
    auth: AuthContext,
    dto: GithubLinkDto,
  ): Promise<AppVersionView> {
    await this.limiter.consume(`upload:${auth.userId}`, 30, 600);
    const version = await this.ownedVersion(versionId, auth.userId);
    if (version.scanStatus !== 'draft') {
      throw new AppException(HttpStatus.CONFLICT, 'VERSION_NOT_EDITABLE');
    }
    const link = parseGithubLink(dto.url);
    if (!link) throw new AppException(HttpStatus.BAD_REQUEST, 'LINK_NOT_ALLOWED');
    const fileName = cleanFileName(link.fileName ?? '') || link.repository;
    await this.putFile(version.id, dto.platform, {
      externalUrl: link.url,
      scanStatus: 'not_scanned',
      fileName,
      fileType: 'github',
    });
    return this.view(version.id, auth.userId);
  }

  /** Adds a file or link to a draft, in place of the one for the same platform. */
  private async putFile(
    versionId: string,
    platform: FilePlatform,
    data: Omit<Prisma.AppFileUncheckedCreateInput, 'versionId' | 'platform'>,
  ): Promise<void> {
    const replacedKey = await this.prisma.$transaction(async (tx) => {
      // Re-check under a row lock: a submit may have happened meanwhile.
      if (!(await lockDraft(tx, versionId))) {
        throw new AppException(HttpStatus.CONFLICT, 'VERSION_NOT_EDITABLE');
      }
      const replaced = await tx.appFile.findUnique({
        where: { versionId_platform: { versionId, platform } },
        select: { id: true, storageKey: true },
      });
      if (replaced) await tx.appFile.delete({ where: { id: replaced.id } });
      await tx.appFile.create({ data: { ...data, versionId, platform } });
      return replaced?.storageKey ?? null;
    });
    if (replacedKey) await this.removeObject(replacedKey);
  }

  /** DELETE /files/{id}: only while the version is a draft. */
  async deleteFile(fileId: string, auth: AuthContext): Promise<AppVersionView> {
    const file = await this.prisma.appFile.findUnique({
      where: { id: fileId },
      select: { id: true, versionId: true, storageKey: true },
    });
    if (!file) throw new AppException(HttpStatus.NOT_FOUND, 'FILE_NOT_FOUND');
    const version = await this.ownedVersion(file.versionId, auth.userId);
    const removed = await this.prisma.$transaction(async (tx) => {
      if (!(await lockDraft(tx, version.id))) return false;
      await tx.appFile.delete({ where: { id: file.id } });
      return true;
    });
    if (!removed) throw new AppException(HttpStatus.CONFLICT, 'VERSION_NOT_EDITABLE');
    if (file.storageKey) await this.removeObject(file.storageKey);
    return this.view(version.id, auth.userId);
  }

  private async removeObject(key: string): Promise<void> {
    await deleteObject(this.s3, { bucket: this.env.S3_BUCKET_QUARANTINE, key }).catch(
      (error: Error) => this.logger.warn(`Could not delete quarantine object: ${error.message}`),
    );
  }

  /**
   * POST /versions/{id}/submit: draft → scanning. Every file must be fully uploaded (the
   * object exists with the declared size). After this the files can no longer change through
   * the API, and the scan pins their bytes by SHA-256. GitHub links have nothing to scan: the
   * worker publishes a version of links alone at once.
   */
  async submit(versionId: string, auth: AuthContext): Promise<AppVersionView> {
    const version = await this.ownedVersion(versionId, auth.userId);
    if (version.scanStatus !== 'draft') {
      throw new AppException(HttpStatus.CONFLICT, 'VERSION_NOT_SUBMITTABLE');
    }
    if (version.files.length === 0) throw new AppException(HttpStatus.CONFLICT, 'NO_FILES');
    for (const file of version.files) {
      if (file.externalUrl) continue;
      const stat = await statObject(this.s3, {
        bucket: this.env.S3_BUCKET_QUARANTINE,
        key: quarantineKey(version.id, file.id),
      });
      if (!stat || BigInt(stat.size) !== file.size) {
        throw new AppException(HttpStatus.CONFLICT, 'FILE_NOT_UPLOADED', { fileId: file.id });
      }
    }
    return this.startScan(version.id, auth.userId, 'draft', 'VERSION_NOT_SUBMITTABLE');
  }

  /** POST /versions/{id}/retry: scan_failed → scanning (A6). */
  async retry(versionId: string, auth: AuthContext): Promise<AppVersionView> {
    const version = await this.ownedVersion(versionId, auth.userId);
    if (version.scanStatus !== 'scan_failed') {
      throw new AppException(HttpStatus.CONFLICT, 'VERSION_NOT_RETRYABLE');
    }
    return this.startScan(version.id, auth.userId, 'scan_failed', 'VERSION_NOT_RETRYABLE');
  }

  private async startScan(
    versionId: string,
    userId: string,
    from: 'draft' | 'scan_failed',
    conflictCode: string,
  ): Promise<AppVersionView> {
    const submittedAt = new Date();
    const started = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.appVersion.updateMany({
        where: { id: versionId, scanStatus: from },
        data: { scanStatus: 'scanning', submittedAt },
      });
      if (moved.count === 0) return false;
      await tx.appFile.updateMany({
        where: { versionId, externalUrl: null },
        data: { scanStatus: 'scanning', scanResult: null, sha256: null, scannedAt: null },
      });
      return true;
    });
    if (!started) throw new AppException(HttpStatus.CONFLICT, conflictCode);

    try {
      await this.jobs.scan({ versionId, submittedAt: submittedAt.toISOString() });
    } catch (error) {
      // The queue is down: undo, so the version is not left "scanning" with no job.
      await this.prisma.$transaction([
        this.prisma.appVersion.updateMany({
          where: { id: versionId, scanStatus: 'scanning', submittedAt },
          data: { scanStatus: from, ...(from === 'draft' ? { submittedAt: null } : {}) },
        }),
        this.prisma.appFile.updateMany({
          where: { versionId, scanStatus: 'scanning' },
          data: { scanStatus: from === 'draft' ? 'awaiting_upload' : 'scan_failed' },
        }),
      ]);
      throw new AppException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'INTERNAL_ERROR',
        {},
        { cause: error },
      );
    }
    return this.view(versionId, userId);
  }
}
