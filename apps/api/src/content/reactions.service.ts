import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@itp/db';
import type { ReactionKind, ReactionState } from '@itp/types';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { PRISMA } from '../infra/infra.module';
import type { ResolvedTarget, TargetType } from './targets.service';

type Tx = Prisma.TransactionClient;

/** Adds `delta` to the like counter of the target row, in the same transaction as the reaction. */
async function bumpLikes(
  tx: Tx,
  target: { type: TargetType; id: string },
  delta: number,
): Promise<number> {
  const data = { likeCount: { increment: delta } };
  const select = { likeCount: true };
  if (target.type === 'post')
    return (await tx.post.update({ where: { id: target.id }, data, select })).likeCount;
  if (target.type === 'answer')
    return (await tx.answer.update({ where: { id: target.id }, data, select })).likeCount;
  return (await tx.comment.update({ where: { id: target.id }, data, select })).likeCount;
}

async function currentLikes(tx: Tx, target: { type: TargetType; id: string }): Promise<number> {
  const where = { id: target.id };
  const select = { likeCount: true };
  if (target.type === 'post') return (await tx.post.findUniqueOrThrow({ where, select })).likeCount;
  if (target.type === 'answer')
    return (await tx.answer.findUniqueOrThrow({ where, select })).likeCount;
  return (await tx.comment.findUniqueOrThrow({ where, select })).likeCount;
}

/**
 * Likes. One per person per item, never on your own content, and the counter changes only when
 * a reaction row is really added or removed: the numbers shown are real.
 */
@Injectable()
export class ReactionsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly limiter: RateLimiter,
  ) {}

  async add(userId: string, target: ResolvedTarget, kind: ReactionKind): Promise<ReactionState> {
    if (target.authorId === userId)
      throw new AppException(HttpStatus.BAD_REQUEST, 'CANNOT_REACT_TO_OWN');
    await this.limiter.consume(`reaction:user:${userId}`, 300, 60 * 60);
    const likeCount = await this.prisma.$transaction(async (tx) => {
      const added = await tx.reaction.createMany({
        data: [{ userId, targetType: target.type, targetId: target.id, kind }],
        skipDuplicates: true,
      });
      return added.count === 1 ? bumpLikes(tx, target, 1) : currentLikes(tx, target);
    });
    return { liked: true, likeCount };
  }

  async remove(userId: string, target: ResolvedTarget, kind: ReactionKind): Promise<ReactionState> {
    const likeCount = await this.prisma.$transaction(async (tx) => {
      const removed = await tx.reaction.deleteMany({
        where: { userId, targetType: target.type, targetId: target.id, kind },
      });
      return removed.count === 1 ? bumpLikes(tx, target, -1) : currentLikes(tx, target);
    });
    return { liked: false, likeCount };
  }

  /** Which of these items the viewer has liked. */
  async likedSet(userId: string, type: TargetType, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.reaction.findMany({
      where: { userId, targetType: type, targetId: { in: ids }, kind: 'like' },
      select: { targetId: true },
    });
    return new Set(rows.map((r) => r.targetId));
  }
}
