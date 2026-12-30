import { Inject, Injectable } from '@nestjs/common';
import type { NotificationKind as DbNotificationKind, Prisma, PrismaClient } from '@itp/db';
import type {
  NotificationData,
  NotificationKind,
  NotificationPage,
  NotificationView,
} from '@itp/types';
import { authorSelect, toAuthor } from '../content/author';
import { decodeCursor, pageSize, toPage } from '../content/cursor';
import { PRISMA } from '../infra/infra.module';

export interface NewNotification {
  userId: string;
  kind: NotificationKind;
  /** The person who caused it. Leave out for system and moderation notifications. */
  actorId?: string | null;
  targetType: string;
  targetId: string;
  data: NotificationData;
}

const notificationSelect = {
  id: true,
  kind: true,
  targetType: true,
  targetId: true,
  data: true,
  readAt: true,
  createdAt: true,
  actor: { select: authorSelect },
} as const;

type NotificationRow = Prisma.NotificationGetPayload<{ select: typeof notificationSelect }>;

/** Text values are cut so one notification row stays small whatever the source text is. */
const TEXT_MAX = 300;

function clean(data: NotificationData): NotificationData {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    out[key] = typeof value === 'string' ? value.slice(0, TEXT_MAX) : value;
  }
  return out as NotificationData;
}

function postPath(data: NotificationData): string | null {
  if (!data.postId) return null;
  return `${data.question ? '/questions' : '/posts'}/${data.postId}`;
}

/** The web page a notification opens. Pages that no longer show anything get no link. */
export function notificationHref(kind: NotificationKind, data: NotificationData): string | null {
  switch (kind) {
    case 'answer_created':
    case 'comment_created':
    case 'answer_accepted':
    case 'content_restored':
      return postPath(data);
    case 'content_removed':
      // The removed thing itself is gone; a removed answer or comment still sits on its post.
      return data.contentType === 'post' ? null : postPath(data);
    case 'user_followed':
      return data.username ? `/u/${data.username}` : null;
    case 'version_published':
    case 'version_rejected':
    case 'version_scan_failed':
    case 'app_restored':
    case 'downloads_suspended':
    case 'downloads_resumed':
    case 'version_taken_down':
      return data.slug ? `/publish/${data.slug}` : null;
    case 'app_removed':
    case 'report_resolved':
      return null;
  }
}

/**
 * In-site notifications. Writers pass their transaction so a notification exists exactly when
 * the thing it reports happened. Nobody is notified about their own action.
 */
@Injectable()
export class NotificationsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async create(
    input: NewNotification | NewNotification[],
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const list = (Array.isArray(input) ? input : [input]).filter(
      (n) => n.userId !== (n.actorId ?? null),
    );
    if (list.length === 0) return;
    await tx.notification.createMany({
      data: list.map((n) => ({
        userId: n.userId,
        kind: n.kind as DbNotificationKind,
        actorId: n.actorId ?? null,
        targetType: n.targetType,
        targetId: n.targetId,
        data: clean(n.data) as Prisma.InputJsonObject,
      })),
    });
  }

  /** GET /notifications: newest first. */
  async list(
    userId: string,
    query: { cursor?: string; limit?: number; unread?: boolean },
  ): Promise<NotificationPage> {
    const size = pageSize(query.limit);
    const cursor = decodeCursor(query.cursor);
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: {
          userId,
          ...(query.unread ? { readAt: null } : {}),
          ...(cursor && {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: size + 1,
        select: notificationSelect,
      }),
      this.unreadCount(userId),
    ]);
    return { ...toPage(rows, size, (row) => this.toView(row)), unreadCount };
  }

  /** PATCH /notifications: marks the given notifications (or all) of the caller as read. */
  async markRead(
    userId: string,
    input: { ids?: string[]; all?: boolean },
  ): Promise<{ unreadCount: number }> {
    if (input.all || (input.ids && input.ids.length > 0)) {
      await this.prisma.notification.updateMany({
        // userId in the filter: nobody can touch someone else's notifications.
        where: { userId, readAt: null, ...(input.all ? {} : { id: { in: input.ids } }) },
        data: { readAt: new Date() },
      });
    }
    return { unreadCount: await this.unreadCount(userId) };
  }

  private unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  private toView(row: NotificationRow): NotificationView {
    const data = (row.data ?? {}) as NotificationData;
    const kind = row.kind as NotificationKind;
    return {
      id: row.id,
      kind,
      actor: row.actor ? toAuthor(row.actor) : null,
      data,
      href: notificationHref(kind, data),
      read: row.readAt !== null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
