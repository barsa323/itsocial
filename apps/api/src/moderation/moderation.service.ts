import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import type { Prisma, PrismaClient } from '@itp/db';
import { deleteObject, type S3Client } from '@itp/storage';
import {
  MODERATION_ACTION_TARGETS,
  type ModerationAction,
  type ModerationTargetType,
  RESCAN_PENDING,
  type Role,
} from '@itp/types';
import { isModerator } from '../apps/app-views';
import { FILE_JOBS_QUEUE, type FileJobs } from '../apps/file-jobs';
import { AuditService } from '../audit/audit.module';
import { AppException } from '../common/api-exception.filter';
import { bumpComments } from '../content/comments.service';
import { PRISMA, S3, SERVER_ENV } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';

type Tx = Prisma.TransactionClient;

export interface ModerationInput {
  action: ModerationAction;
  targetType: ModerationTargetType;
  targetId: string;
  reason: string;
}

/** Work done only after the transaction committed: queueing and object storage. */
interface Effects {
  rescanVersionId?: string;
  deleteKeys?: string[];
}

const notFound = () => new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND');
const nothingToChange = () => new AppException(HttpStatus.CONFLICT, 'NOTHING_TO_CHANGE');

/**
 * POST /admin/moderation (B: Moderator "агуулга, программ хянах, нуух"). Each action:
 *   - changes exactly one state, and refuses with NOTHING_TO_CHANGE when it is already so,
 *   - is written to audit_logs as "moderation.<action>" with the moderator's reason, in the
 *     same transaction as the change,
 *   - tells the owner (except rescans and account actions) with the reason.
 * Nobody moderates their own content or account, and accounts of moderators and admins are
 * not suspended here.
 */
@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(S3) private readonly s3: S3Client,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
    @Inject(FILE_JOBS_QUEUE) private readonly jobs: FileJobs,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async act(actorId: string, input: ModerationInput): Promise<{ changed: true }> {
    const allowed: readonly string[] = MODERATION_ACTION_TARGETS[input.action];
    if (!allowed.includes(input.targetType)) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'ACTION_NOT_ALLOWED', {
        action: input.action,
        targetType: input.targetType,
      });
    }
    const effects = await this.prisma.$transaction(async (tx) => {
      const done = await this.apply(tx, actorId, input);
      await this.audit.record(
        {
          actorId,
          action: `moderation.${input.action}`,
          targetType: input.targetType,
          targetId: input.targetId,
          reason: input.reason,
        },
        tx,
      );
      return done;
    });
    await this.afterCommit(effects);
    return { changed: true };
  }

  private apply(tx: Tx, actorId: string, input: ModerationInput): Promise<Effects> {
    switch (input.action) {
      case 'hide':
      case 'restore':
        return this.content(tx, actorId, input);
      case 'remove_app':
      case 'restore_app':
        return this.app(tx, actorId, input);
      case 'suspend_downloads':
      case 'resume_downloads':
      case 'rescan':
      case 'take_down':
        return this.version(tx, actorId, input);
      case 'suspend_user':
      case 'unsuspend_user':
        return this.account(tx, actorId, input);
    }
  }

  private assertNotOwn(ownerId: string, actorId: string): void {
    if (ownerId === actorId) throw new AppException(HttpStatus.FORBIDDEN, 'CANNOT_MODERATE_OWN');
  }

  // ------------------------------------------------------------------ posts, answers, comments

  /**
   * hide: published → removed; restore: removed → published. Content its author deleted stays
   * deleted. Answer and comment counters follow, so the numbers shown stay true.
   */
  private async content(tx: Tx, actorId: string, input: ModerationInput): Promise<Effects> {
    const hide = input.action === 'hide';
    const from = hide ? ('published' as const) : ('removed' as const);
    const to = hide ? ('removed' as const) : ('published' as const);
    const id = input.targetId;
    let ownerId: string;
    let post: { id: string; title: string; type: string };

    if (input.targetType === 'post') {
      const row = await tx.post.findUnique({
        where: { id },
        select: { id: true, authorId: true, title: true, type: true },
      });
      if (!row) throw notFound();
      this.assertNotOwn(row.authorId, actorId);
      const moved = await tx.post.updateMany({ where: { id, status: from }, data: { status: to } });
      if (moved.count === 0) throw nothingToChange();
      ownerId = row.authorId;
      post = row;
    } else if (input.targetType === 'answer') {
      const row = await tx.answer.findUnique({
        where: { id },
        select: {
          authorId: true,
          postId: true,
          post: { select: { id: true, title: true, type: true } },
        },
      });
      if (!row) throw notFound();
      this.assertNotOwn(row.authorId, actorId);
      const moved = await tx.answer.updateMany({
        where: { id, status: from },
        data: { status: to },
      });
      if (moved.count === 0) throw nothingToChange();
      await tx.post.update({
        where: { id: row.postId },
        data: { answerCount: { increment: hide ? -1 : 1 } },
      });
      ownerId = row.authorId;
      post = row.post;
    } else {
      const row = await tx.comment.findUnique({
        where: { id },
        select: { authorId: true, targetType: true, targetId: true },
      });
      if (!row) throw notFound();
      this.assertNotOwn(row.authorId, actorId);
      const moved = await tx.comment.updateMany({
        where: { id, status: from },
        data: { status: to },
      });
      if (moved.count === 0) throw nothingToChange();
      const parent = row.targetType === 'post' ? ('post' as const) : ('answer' as const);
      await bumpComments(tx, { type: parent, id: row.targetId }, hide ? -1 : 1);
      const postSelect = { id: true, title: true, type: true } as const;
      post =
        parent === 'post'
          ? await tx.post.findUniqueOrThrow({ where: { id: row.targetId }, select: postSelect })
          : (
              await tx.answer.findUniqueOrThrow({
                where: { id: row.targetId },
                select: { post: { select: postSelect } },
              })
            ).post;
      ownerId = row.authorId;
    }

    await this.notifications.create(
      {
        userId: ownerId,
        kind: hide ? 'content_removed' : 'content_restored',
        targetType: input.targetType,
        targetId: id,
        data: {
          contentType: input.targetType as 'post' | 'answer' | 'comment',
          title: post.title,
          postId: post.id,
          question: post.type === 'question',
          reason: input.reason,
        },
      },
      tx,
    );
    return {};
  }

  // ------------------------------------------------------------------ apps

  /**
   * remove_app: draft or published → removed (gone from the catalogue, search and downloads;
   * its versions leave the review queue). restore_app: back to published when it has a
   * published version, otherwise to draft.
   */
  private async app(tx: Tx, actorId: string, input: ModerationInput): Promise<Effects> {
    const id = input.targetId;
    const app = await tx.app.findUnique({
      where: { id },
      select: { ownerId: true, name: true, slug: true },
    });
    if (!app) throw notFound();
    this.assertNotOwn(app.ownerId, actorId);
    const remove = input.action === 'remove_app';
    let moved;
    if (remove) {
      moved = await tx.app.updateMany({
        where: { id, status: { in: ['draft', 'published'] } },
        data: { status: 'removed' },
      });
    } else {
      const published = await tx.appVersion.count({
        where: { appId: id, scanStatus: 'published' },
      });
      moved = await tx.app.updateMany({
        where: { id, status: 'removed' },
        data: { status: published > 0 ? 'published' : 'draft' },
      });
    }
    if (moved.count === 0) throw nothingToChange();
    await this.notifications.create(
      {
        userId: app.ownerId,
        kind: remove ? 'app_removed' : 'app_restored',
        targetType: 'app',
        targetId: id,
        data: { app: app.name, slug: app.slug, reason: input.reason },
      },
      tx,
    );
    return {};
  }

  // ------------------------------------------------------------------ published versions

  /**
   * Actions on a published version (task A6 and B publish flow: after a report the download
   * button can be suspended and the files scanned again):
   *   suspend_downloads / resume_downloads: the per-file flag, only ever set by a moderator.
   *   rescan:    the worker scans the public copies again and records rescan_result; it does
   *              not change any state by itself.
   *   take_down: published → taken_down, for good. The public copies are deleted; the
   *              quarantine copy stays as evidence.
   */
  private async version(tx: Tx, actorId: string, input: ModerationInput): Promise<Effects> {
    const id = input.targetId;
    // Lock the version so two moderators cannot act on it at the same moment.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM app_versions WHERE id = ${id}::uuid FOR UPDATE`;
    if (locked.length === 0) throw notFound();
    const version = await tx.appVersion.findUniqueOrThrow({
      where: { id },
      select: {
        version: true,
        scanStatus: true,
        app: { select: { name: true, slug: true, ownerId: true } },
        files: { select: { publicKey: true } },
      },
    });
    this.assertNotOwn(version.app.ownerId, actorId);
    if (version.scanStatus !== 'published') {
      throw new AppException(HttpStatus.CONFLICT, 'ACTION_NOT_ALLOWED', {
        status: version.scanStatus,
      });
    }
    const notify = (kind: 'downloads_suspended' | 'downloads_resumed' | 'version_taken_down') =>
      this.notifications.create(
        {
          userId: version.app.ownerId,
          kind,
          targetType: 'app_version',
          targetId: id,
          data: {
            app: version.app.name,
            slug: version.app.slug,
            version: version.version,
            reason: input.reason,
          },
        },
        tx,
      );

    switch (input.action) {
      case 'suspend_downloads':
      case 'resume_downloads': {
        const suspend = input.action === 'suspend_downloads';
        const moved = await tx.appFile.updateMany({
          where: { versionId: id, downloadsSuspended: !suspend },
          data: { downloadsSuspended: suspend },
        });
        if (moved.count === 0) throw nothingToChange();
        await notify(suspend ? 'downloads_suspended' : 'downloads_resumed');
        return {};
      }
      case 'rescan': {
        const marked = await tx.appFile.updateMany({
          where: { versionId: id, publicKey: { not: null } },
          data: { rescanResult: RESCAN_PENDING, rescannedAt: null },
        });
        if (marked.count === 0) throw new AppException(HttpStatus.CONFLICT, 'ACTION_NOT_ALLOWED');
        return { rescanVersionId: id };
      }
      default: {
        await tx.appVersion.update({ where: { id }, data: { scanStatus: 'taken_down' } });
        await tx.appFile.updateMany({ where: { versionId: id }, data: { publicKey: null } });
        await notify('version_taken_down');
        return {
          deleteKeys: version.files.flatMap((f) => (f.publicKey ? [f.publicKey] : [])),
        };
      }
    }
  }

  // ------------------------------------------------------------------ accounts

  /**
   * suspend_user: the account is closed at once (every session revoked; the auth guard refuses
   * it on the next request) and everything it wrote or published is hidden while suspended.
   */
  private async account(tx: Tx, actorId: string, input: ModerationInput): Promise<Effects> {
    const id = input.targetId;
    this.assertNotOwn(id, actorId);
    const user = await tx.user.findUnique({
      where: { id },
      select: { roles: { select: { role: true } } },
    });
    if (!user) throw new AppException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND');
    if (isModerator(user.roles.map((r) => r.role as Role))) {
      throw new AppException(HttpStatus.FORBIDDEN, 'CANNOT_MODERATE_STAFF');
    }
    const suspend = input.action === 'suspend_user';
    const moved = await tx.user.updateMany({
      where: { id, status: suspend ? 'active' : 'suspended' },
      data: { status: suspend ? 'suspended' : 'active' },
    });
    if (moved.count === 0) throw nothingToChange();
    if (suspend) {
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return {};
  }

  // ------------------------------------------------------------------ after commit

  private async afterCommit(effects: Effects): Promise<void> {
    for (const key of effects.deleteKeys ?? []) {
      // The database already says nothing is public; a copy left behind cannot be reached
      // because links are signed only for published files. Cleanup of leftovers: DECISIONS M5.
      await deleteObject(this.s3, { bucket: this.env.S3_BUCKET_PUBLIC, key }).catch(
        (error: unknown) =>
          this.logger.warn(`Could not delete public copy ${key}: ${String(error)}`),
      );
    }
    if (effects.rescanVersionId) {
      const versionId = effects.rescanVersionId;
      try {
        await this.jobs.rescan({ versionId });
      } catch (error) {
        await this.prisma.appFile.updateMany({
          where: { versionId, rescanResult: RESCAN_PENDING },
          data: { rescanResult: 'failed:queue_unavailable', rescannedAt: new Date() },
        });
        throw new AppException(
          HttpStatus.SERVICE_UNAVAILABLE,
          'INTERNAL_ERROR',
          {},
          { cause: error },
        );
      }
    }
  }
}
