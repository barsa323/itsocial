import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isUniqueViolation, type Prisma, type PrismaClient } from '@itp/db';
import type { AnswerView, Page } from '@itp/types';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { PRISMA } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';
import { activeAuthor, authorSelect, toAuthor } from './author';
import { decodeCursor, encodeCursor, pageSize } from './cursor';
import { ReactionsService } from './reactions.service';

const answerSelect = {
  id: true,
  postId: true,
  authorId: true,
  body: true,
  isAccepted: true,
  commentCount: true,
  likeCount: true,
  createdAt: true,
  editedAt: true,
  author: { select: authorSelect },
} as const;

type AnswerRow = Prisma.AnswerGetPayload<{ select: typeof answerSelect }>;

/** Cursor that means "from the first answer that is not the accepted one". */
const START = { createdAt: new Date(0), id: '00000000-0000-0000-0000-000000000000' };

const visibleQuestion = {
  status: 'published' as const,
  type: 'question' as const,
  ...activeAuthor,
};

@Injectable()
export class AnswersService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly limiter: RateLimiter,
    private readonly reactions: ReactionsService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * The accepted answer first, then the others from oldest to newest. Later pages hold only
   * answers that are not accepted, after the cursor.
   */
  async list(
    postId: string,
    query: { cursor?: string; limit?: number },
    viewerId?: string,
  ): Promise<Page<AnswerView>> {
    await this.requireQuestion(postId);
    const size = pageSize(query.limit);
    const cursor = decodeCursor(query.cursor);
    const rows = await this.prisma.answer.findMany({
      where: {
        postId,
        status: 'published',
        ...activeAuthor,
        ...(cursor && {
          isAccepted: false,
          OR: [
            { createdAt: { gt: cursor.createdAt } },
            { createdAt: cursor.createdAt, id: { gt: cursor.id } },
          ],
        }),
      },
      orderBy: [{ isAccepted: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: size + 1,
      select: answerSelect,
    });
    const items = rows.slice(0, size);
    const liked = viewerId
      ? await this.reactions.likedSet(
          viewerId,
          'answer',
          items.map((r) => r.id),
        )
      : null;
    const last = items.at(-1);
    return {
      items: items.map((row) => this.toView(row, viewerId, liked)),
      nextCursor: rows.length > size && last ? encodeCursor(last.isAccepted ? START : last) : null,
    };
  }

  async create(postId: string, authorId: string, body: string): Promise<AnswerView> {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, status: 'published', ...activeAuthor },
      select: { type: true, title: true, authorId: true },
    });
    if (!post) throw new AppException(HttpStatus.NOT_FOUND, 'POST_NOT_FOUND');
    if (post.type !== 'question') throw new AppException(HttpStatus.BAD_REQUEST, 'NOT_A_QUESTION');
    await this.limiter.consume(`answer:user:${authorId}`, 30, 60 * 60);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.answer.create({
        data: { postId, authorId, body },
        select: answerSelect,
      });
      await tx.post.update({ where: { id: postId }, data: { answerCount: { increment: 1 } } });
      await this.notifications.create(
        {
          userId: post.authorId,
          actorId: authorId,
          kind: 'answer_created',
          targetType: 'answer',
          targetId: created.id,
          data: { title: post.title, postId, question: true },
        },
        tx,
      );
      return created;
    });
    return this.toView(row, authorId, new Set());
  }

  async update(id: string, viewerId: string, body: string): Promise<AnswerView> {
    await this.requireOwnAnswer(id, viewerId);
    const row = await this.prisma.answer.update({
      where: { id },
      data: { body, editedAt: new Date() },
      select: answerSelect,
    });
    const liked = await this.reactions.likedSet(viewerId, 'answer', [id]);
    return this.toView(row, viewerId, liked);
  }

  /**
   * Soft delete. A deleted answer is no longer accepted and no longer counted. (An answer a
   * moderator hides keeps its accepted mark, so restoring it brings the mark back.)
   */
  async remove(id: string, viewerId: string): Promise<void> {
    const answer = await this.requireOwnAnswer(id, viewerId);
    await this.prisma.$transaction([
      this.prisma.answer.update({ where: { id }, data: { status: 'deleted', isAccepted: false } }),
      this.prisma.post.update({
        where: { id: answer.postId },
        data: { answerCount: { decrement: 1 } },
      }),
    ]);
  }

  /** Only the person who asked the question may choose (or change) the accepted answer. */
  async accept(id: string, viewerId: string): Promise<{ acceptedAnswerId: string }> {
    const answer = await this.requireQuestionOwner(id, viewerId);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.answer.updateMany({
          where: { postId: answer.postId, isAccepted: true, NOT: { id } },
          data: { isAccepted: false },
        });
        await tx.answer.update({ where: { id }, data: { isAccepted: true } });
        // Accepting the same answer again says nothing new.
        if (!answer.isAccepted) {
          await this.notifications.create(
            {
              userId: answer.authorId,
              actorId: viewerId,
              kind: 'answer_accepted',
              targetType: 'answer',
              targetId: id,
              data: { title: answer.post.title, postId: answer.postId, question: true },
            },
            tx,
          );
        }
      });
    } catch (error) {
      // Two accepts at the same moment: the unique index lets only one through.
      if (isUniqueViolation(error))
        throw new AppException(HttpStatus.CONFLICT, 'CONFLICT', {}, { cause: error });
      throw error;
    }
    return { acceptedAnswerId: id };
  }

  async unaccept(id: string, viewerId: string): Promise<void> {
    await this.requireQuestionOwner(id, viewerId);
    await this.prisma.answer.update({ where: { id }, data: { isAccepted: false } });
  }

  // ------------------------------------------------------------------ helpers

  private toView(
    row: AnswerRow,
    viewerId: string | undefined,
    liked: Set<string> | null,
  ): AnswerView {
    return {
      id: row.id,
      postId: row.postId,
      body: row.body,
      author: toAuthor(row.author),
      isAccepted: row.isAccepted,
      commentCount: row.commentCount,
      likeCount: row.likeCount,
      createdAt: row.createdAt.toISOString(),
      editedAt: row.editedAt?.toISOString() ?? null,
      ...(liked ? { viewerLiked: liked.has(row.id) } : {}),
      viewerIsAuthor: row.authorId === viewerId,
    };
  }

  private async requireQuestion(postId: string): Promise<void> {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, status: 'published', ...activeAuthor },
      select: { type: true },
    });
    if (!post) throw new AppException(HttpStatus.NOT_FOUND, 'POST_NOT_FOUND');
    if (post.type !== 'question') throw new AppException(HttpStatus.BAD_REQUEST, 'NOT_A_QUESTION');
  }

  private async findVisible(id: string) {
    const answer = await this.prisma.answer.findFirst({
      where: { id, status: 'published', ...activeAuthor, post: visibleQuestion },
      select: {
        postId: true,
        authorId: true,
        isAccepted: true,
        post: { select: { authorId: true, title: true } },
      },
    });
    if (!answer) throw new AppException(HttpStatus.NOT_FOUND, 'ANSWER_NOT_FOUND');
    return answer;
  }

  private async requireOwnAnswer(id: string, viewerId: string) {
    const answer = await this.findVisible(id);
    if (answer.authorId !== viewerId)
      throw new AppException(HttpStatus.FORBIDDEN, 'NOT_CONTENT_OWNER');
    return answer;
  }

  private async requireQuestionOwner(id: string, viewerId: string) {
    const answer = await this.findVisible(id);
    if (answer.post.authorId !== viewerId)
      throw new AppException(HttpStatus.FORBIDDEN, 'NOT_QUESTION_OWNER');
    return answer;
  }
}
