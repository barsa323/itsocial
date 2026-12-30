import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Injectable,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { PrismaClient } from '@itp/db';
import {
  Authenticated,
  type AuthContext,
  CurrentAuth,
  MemberOnly,
} from '../auth/access.decorators';
import { AppException } from '../common/api-exception.filter';
import { PRISMA } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';

/** "Started following you" is sent at most once in this many days per pair of people. */
const FOLLOW_NOTICE_DAYS = 30;

/** Followable things. */
const FOLLOW_TYPES = ['user', 'tag'] as const;
type FollowType = (typeof FOLLOW_TYPES)[number];

function parseType(type: string): FollowType {
  if (!(FOLLOW_TYPES as readonly string[]).includes(type)) {
    throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND');
  }
  return type as FollowType;
}

@Injectable()
export class FollowsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly notifications: NotificationsService,
  ) {}

  async follow(followerId: string, type: FollowType, targetId: string): Promise<void> {
    if (type === 'user') {
      if (followerId === targetId) {
        throw new AppException(HttpStatus.BAD_REQUEST, 'CANNOT_FOLLOW_SELF');
      }
      const target = await this.prisma.user.findUnique({
        where: { id: targetId },
        select: { status: true },
      });
      if (!target || target.status !== 'active') {
        throw new AppException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND');
      }
    } else {
      const tag = await this.prisma.tag.findUnique({
        where: { id: targetId },
        select: { id: true },
      });
      if (!tag) throw new AppException(HttpStatus.NOT_FOUND, 'TAG_NOT_FOUND');
    }
    // Idempotent: following twice is the same as following once.
    const created = await this.prisma.follow.createMany({
      data: [{ followerId, targetType: type, targetId }],
      skipDuplicates: true,
    });
    if (type === 'user' && created.count === 1) await this.notifyFollowed(followerId, targetId);
  }

  /**
   * "X started following you", at most once in FOLLOW_NOTICE_DAYS per pair, so following and
   * unfollowing again and again cannot flood someone's notifications.
   */
  private async notifyFollowed(followerId: string, targetId: string): Promise<void> {
    const since = new Date(Date.now() - FOLLOW_NOTICE_DAYS * 24 * 60 * 60 * 1000);
    const recent = await this.prisma.notification.findFirst({
      where: {
        userId: targetId,
        actorId: followerId,
        kind: 'user_followed',
        createdAt: { gte: since },
      },
      select: { id: true },
    });
    if (recent) return;
    const follower = await this.prisma.user.findUniqueOrThrow({
      where: { id: followerId },
      select: { username: true },
    });
    await this.notifications.create({
      userId: targetId,
      actorId: followerId,
      kind: 'user_followed',
      targetType: 'user',
      targetId: followerId,
      data: { username: follower.username },
    });
  }

  async unfollow(followerId: string, type: FollowType, targetId: string): Promise<void> {
    await this.prisma.follow.deleteMany({ where: { followerId, targetType: type, targetId } });
  }

  async isFollowing(followerId: string, type: FollowType, targetId: string): Promise<boolean> {
    const row = await this.prisma.follow.findUnique({
      where: { followerId_targetType_targetId: { followerId, targetType: type, targetId } },
    });
    return row !== null;
  }
}

@ApiTags('follows')
@Controller('follows/:type/:id')
export class FollowsController {
  constructor(private readonly follows: FollowsService) {}

  @Authenticated()
  @Get()
  async status(
    @CurrentAuth() auth: AuthContext,
    @Param('type') type: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<{ following: boolean }> {
    return { following: await this.follows.isFollowing(auth.userId, parseType(type), id) };
  }

  @MemberOnly()
  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  follow(
    @CurrentAuth() auth: AuthContext,
    @Param('type') type: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    return this.follows.follow(auth.userId, parseType(type), id);
  }

  @MemberOnly()
  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  unfollow(
    @CurrentAuth() auth: AuthContext,
    @Param('type') type: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    return this.follows.unfollow(auth.userId, parseType(type), id);
  }
}
