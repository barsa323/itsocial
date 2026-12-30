import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import type { PrismaClient } from '@itp/db';
import { createDownloadUrl, type S3Client } from '@itp/storage';
import type { AppCategory, DownloadLink, ReviewQueueItem } from '@itp/types';
import type { AuthContext } from '../auth/access.decorators';
import { AuditService } from '../audit/audit.module';
import { AppException } from '../common/api-exception.filter';
import { toAuthor } from '../content/author';
import { PRISMA, S3_PRESIGNER, SERVER_ENV } from '../infra/infra.module';
import { MAILER, type Mailer } from '../mail/mail.module';
import { appOwnerSelect, type AppRow, toVersionView } from './app-views';
import type { VersionDecisionDto } from './apps.dto';
import { versionSelect } from './apps.service';
import { FILE_JOBS_QUEUE, type FileJobs } from './file-jobs';

const queueAppSelect = {
  id: true,
  slug: true,
  name: true,
  summary: true,
  category: true,
  status: true,
  publishedAt: true,
  ownerId: true,
  owner: {
    select: {
      ...appOwnerSelect,
      email: true,
      profile: { select: { displayName: true, githubUrl: true } },
    },
  },
} as const;

/** Moderator side of publishing (B: publish flow). Every decision goes to audit_logs. */
@Injectable()
export class ReviewService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(S3_PRESIGNER) private readonly presigner: S3Client,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
    @Inject(FILE_JOBS_QUEUE) private readonly jobs: FileJobs,
    @Inject(MAILER) private readonly mailer: Mailer,
    private readonly audit: AuditService,
  ) {}

  /** GET /admin/review-queue: clean versions waiting for a decision, oldest first. */
  async queue(): Promise<ReviewQueueItem[]> {
    const versions = await this.prisma.appVersion.findMany({
      // A removed app's versions wait until a moderator restores the app.
      where: { scanStatus: 'in_review', reviewedAt: null, app: { status: { not: 'removed' } } },
      orderBy: { submittedAt: 'asc' },
      take: 100,
      select: { ...versionSelect, appId: true, app: { select: queueAppSelect } },
    });
    const appIds = [...new Set(versions.map((v) => v.appId))];
    const everPublished = new Set(
      (
        await this.prisma.appVersion.findMany({
          where: { appId: { in: appIds }, scanStatus: { in: ['published', 'taken_down'] } },
          select: { appId: true },
          distinct: ['appId'],
        })
      ).map((v) => v.appId),
    );
    return versions.map((version) => ({
      app: {
        id: version.app.id,
        slug: version.app.slug,
        name: version.app.name,
        summary: version.app.summary,
        category: version.app.category as AppCategory,
        status: version.app.status,
        owner: toAuthor(version.app.owner),
        githubUrl: version.app.owner.profile?.githubUrl ?? null,
      },
      version: toVersionView(version, version.app as AppRow, true, true),
      isFirstVersion: !everPublished.has(version.appId),
    }));
  }

  private async pendingVersion(versionId: string) {
    const version = await this.prisma.appVersion.findUnique({
      where: { id: versionId },
      select: {
        id: true,
        version: true,
        scanStatus: true,
        reviewedAt: true,
        app: { select: queueAppSelect },
      },
    });
    if (!version) throw new AppException(HttpStatus.NOT_FOUND, 'VERSION_NOT_FOUND');
    return version;
  }

  /**
   * POST /admin/versions/{id}/decision.
   *   approve: in_review stays in_review with reviewed_at set ("publishing") and the worker
   *            copies the scanned bytes to the public bucket, then moves it to published.
   *   reject:  in_review → rejected with the moderator's reason, sent to the developer.
   * Nobody decides on their own app.
   */
  async decide(
    versionId: string,
    auth: AuthContext,
    dto: VersionDecisionDto,
  ): Promise<{ status: 'publishing' | 'rejected' }> {
    const version = await this.pendingVersion(versionId);
    if (version.app.status === 'removed') {
      throw new AppException(HttpStatus.CONFLICT, 'VERSION_NOT_IN_REVIEW');
    }
    if (version.app.ownerId === auth.userId) {
      throw new AppException(HttpStatus.FORBIDDEN, 'CANNOT_REVIEW_OWN');
    }
    const reason = dto.reason?.trim() ?? '';
    if (dto.decision === 'reject' && reason.length < 3) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'REJECT_REASON_REQUIRED');
    }
    const reviewedAt = new Date();

    const decided = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.appVersion.updateMany({
        where: { id: version.id, scanStatus: 'in_review', reviewedAt: null },
        data:
          dto.decision === 'approve'
            ? { reviewedAt, reviewedById: auth.userId }
            : {
                scanStatus: 'rejected',
                rejectCode: 'moderator',
                rejectReason: reason,
                reviewedAt,
                reviewedById: auth.userId,
              },
      });
      if (moved.count === 0) return false;
      await this.audit.record(
        {
          actorId: auth.userId,
          action: dto.decision === 'approve' ? 'app_version.approve' : 'app_version.reject',
          targetType: 'app_version',
          targetId: version.id,
          reason: reason || null,
        },
        tx,
      );
      return true;
    });
    if (!decided) throw new AppException(HttpStatus.CONFLICT, 'VERSION_NOT_IN_REVIEW');

    if (dto.decision === 'reject') {
      await this.mailer.send({
        to: version.app.owner.email,
        template: 'version_rejected',
        params: {
          username: version.app.owner.username,
          link: `${this.env.WEB_ORIGIN}/publish/${version.app.slug}`,
          app: version.app.name,
          version: version.version,
          reason,
        },
      });
      return { status: 'rejected' };
    }

    try {
      await this.jobs.publish({ versionId: version.id });
    } catch (error) {
      // The queue is down: the approval did not take effect. The audit entry stays (it is
      // append-only); the version goes back to the queue for another try.
      await this.prisma.appVersion.updateMany({
        where: { id: version.id, scanStatus: 'in_review', reviewedAt },
        data: { reviewedAt: null, reviewedById: null },
      });
      throw new AppException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'INTERNAL_ERROR',
        {},
        { cause: error },
      );
    }
    return { status: 'publishing' };
  }

  /**
   * POST /admin/files/{id}/download-url: a 5-minute link to a file waiting for review, from
   * the private bucket, so the moderator can look at it. Only for clean files of versions in
   * review: never for unscanned or infected files. A GitHub link has no copy here; the review
   * queue shows its address instead.
   */
  async reviewDownloadUrl(fileId: string): Promise<DownloadLink> {
    const file = await this.prisma.appFile.findUnique({
      where: { id: fileId },
      select: {
        storageKey: true,
        fileName: true,
        sha256: true,
        scanStatus: true,
        version: { select: { scanStatus: true } },
      },
    });
    if (!file) throw new AppException(HttpStatus.NOT_FOUND, 'FILE_NOT_FOUND');
    if (
      file.scanStatus !== 'clean' ||
      !file.storageKey ||
      !file.sha256 ||
      file.version.scanStatus !== 'in_review'
    ) {
      throw new AppException(HttpStatus.CONFLICT, 'DOWNLOAD_UNAVAILABLE');
    }
    const ttl = this.env.DOWNLOAD_URL_TTL_SECONDS;
    return {
      url: await createDownloadUrl(this.presigner, {
        bucket: this.env.S3_BUCKET_QUARANTINE,
        key: file.storageKey,
        fileName: file.fileName,
        expiresInSeconds: ttl,
      }),
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
      fileName: file.fileName,
      sha256: file.sha256,
    };
  }
}
