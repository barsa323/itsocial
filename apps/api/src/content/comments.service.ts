import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@itp/db';
import type { CommentView, Page } from '@itp/types';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { PRISMA } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';
import { activeAuthor, authorSelect, toAuthor } from './author';
import { decodeCursor, pageSize, toPage } from './cursor';
import { ReactionsService } from './reactions.service';
import type { ResolvedTarget } from './targets.service';

const commentSelect = {
  id: true,
  authorId: true,
  targetType: true,
  targetId: true,
  body: true,
  likeCount: true,
  createdAt: true,
  author: { select: authorSelect },
} as const;

type CommentRow = Prisma.CommentGetPayload<{ select: typeof commentSelect }>;
type Tx = Prisma.TransactionClient;

/** Keeps posts.comment_count and answers.comment_count equal to their published comments. */
export async function bumpComments(
  tx: Tx,
  target: { type: 'post' | 'answer'; id: string },
  delta: number,
) {
  const data = { commentCount: { increment: delta } };
  if (target.type === 'post') await tx.post.update({ where: { id: target.id }, data });
  else await tx.answer.update({ where: { id: target.id }, data });
}

/** Plain-text comments on posts and answers, oldest first. */
@Injectable()
export class CommentsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly limiter: RateLimiter,
    private readonly reactions: ReactionsService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(
    target: ResolvedTarget,
    query: { cursor?: string; limit?: number },
    viewerId?: string,
  ): Promise<Page<CommentView>> {
    const size = pageSize(query.limit);
    const cursor = decodeCursor(query.cursor);
    const rows = await this.prisma.comment.findMany({
      where: {
        targetType: target.type,
        targetId: target.id,
        status: 'published',
        ...activeAuthor,
        ...(cursor && {
          OR: [
            { createdAt: { gt: cursor.createdAt } },
            { createdAt: cursor.createdAt, id: { gt: cursor.id } },
          ],
        }),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: size + 1,
      select: commentSelect,
    });
    const liked = viewerId
      ? await this.reactions.likedSet(
          viewerId,
          'comment',
          rows.map((r) => r.id),
        )
      : null;
    return toPage(rows, size, (row) => this.toView(row, viewerId, liked));
  }

  async create(target: ResolvedTarget, authorId: string, body: string): Promise<CommentView> {
    if (target.type === 'comment') throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND');
    await this.limiter.consume(`comment:user:${authorId}`, 60, 60 * 60);
    const parent = { type: target.type, id: target.id };
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.comment.create({
        data: { authorId, targetType: target.type, targetId: target.id, body },
        select: commentSelect,
      });
      await bumpComments(tx, parent, 1);
      const post =
        target.type === 'post'
          ? await tx.post.findUniqueOrThrow({
              where: { id: target.id },
              select: { id: true, title: true, type: true },
            })
          : (
              await tx.answer.findUniqueOrThrow({
                where: { id: target.id },
                select: { post: { select: { id: true, title: true, type: true } } },
              })
            ).post;
      await this.notifications.create(
        {
          userId: target.authorId,
          actorId: authorId,
          kind: 'comment_created',
          targetType: 'comment',
          targetId: created.id,
          data: { title: post.title, postId: post.id, question: post.type === 'question' },
        },
        tx,
      );
      return created;
    });
    return this.toView(row, authorId, new Set());
  }

  async remove(id: string, viewerId: string): Promise<void> {
    const comment = await this.prisma.comment.findFirst({
      where: { id, status: 'published', ...activeAuthor },
      select: { authorId: true, targetType: true, targetId: true },
    });
    if (!comment) throw new AppException(HttpStatus.NOT_FOUND, 'COMMENT_NOT_FOUND');
    if (comment.authorId !== viewerId)
      throw new AppException(HttpStatus.FORBIDDEN, 'NOT_CONTENT_OWNER');
    const parent = {
      type: comment.targetType === 'post' ? ('post' as const) : ('answer' as const),
      id: comment.targetId,
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.comment.update({ where: { id }, data: { status: 'deleted' } });
      await bumpComments(tx, parent, -1);
    });
  }

  private toView(
    row: CommentRow,
    viewerId: string | undefined,
    liked: Set<string> | null,
  ): CommentView {
    return {
      id: row.id,
      body: row.body,
      author: toAuthor(row.author),
      likeCount: row.likeCount,
      createdAt: row.createdAt.toISOString(),
      ...(liked ? { viewerLiked: liked.has(row.id) } : {}),
      viewerIsAuthor: row.authorId === viewerId,
    };
  }
}
