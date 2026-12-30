import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@itp/db';
import { AppException } from '../common/api-exception.filter';
import { PRISMA } from '../infra/infra.module';

export type TargetType = 'post' | 'answer' | 'comment';

/** URL segment → stored target type. Anything else is a 404, like any unknown path. */
const SEGMENTS: Record<string, TargetType> = {
  posts: 'post',
  answers: 'answer',
  comments: 'comment',
};

export interface ResolvedTarget {
  type: TargetType;
  id: string;
  authorId: string;
}

const NOT_FOUND = {
  post: 'POST_NOT_FOUND',
  answer: 'ANSWER_NOT_FOUND',
  comment: 'COMMENT_NOT_FOUND',
} as const;

/**
 * Finds the thing a comment or reaction points at, and only if it is visible: published, its
 * author active, and (for answers and comments) its parent visible too.
 */
@Injectable()
export class TargetsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  parseSegment(segment: string, allowed: readonly string[]): TargetType {
    const type = SEGMENTS[segment];
    if (!type || !allowed.includes(segment))
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND');
    return type;
  }

  async resolve(type: TargetType, id: string): Promise<ResolvedTarget> {
    const authorId = await this.visibleAuthor(type, id);
    if (!authorId) throw new AppException(HttpStatus.NOT_FOUND, NOT_FOUND[type]);
    return { type, id, authorId };
  }

  private async visibleAuthor(type: TargetType, id: string): Promise<string | null> {
    const active = { author: { status: 'active' as const } };
    if (type === 'post') {
      const post = await this.prisma.post.findFirst({
        where: { id, status: 'published', ...active },
        select: { authorId: true },
      });
      return post?.authorId ?? null;
    }
    if (type === 'answer') {
      const answer = await this.prisma.answer.findFirst({
        where: { id, status: 'published', ...active, post: { status: 'published', ...active } },
        select: { authorId: true },
      });
      return answer?.authorId ?? null;
    }
    const comment = await this.prisma.comment.findFirst({
      where: { id, status: 'published', ...active },
      select: { authorId: true, targetType: true, targetId: true },
    });
    if (!comment) return null;
    // A comment is visible only while the post or answer under it is.
    const parent = await this.visibleAuthor(
      comment.targetType === 'post' ? 'post' : 'answer',
      comment.targetId,
    );
    return parent ? comment.authorId : null;
  }
}
