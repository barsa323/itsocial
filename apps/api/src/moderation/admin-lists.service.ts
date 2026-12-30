import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@itp/db';
import type { AdminUserView, AuditLogView, Page } from '@itp/types';
import { decodeCursor, pageSize, toPage } from '../content/cursor';
import { PRISMA } from '../infra/infra.module';
import { ownerSelect, toOwner } from './report-targets.service';

const ADMIN_USERS_MAX = 50;

/** Read-only lists for the moderator panel. Emails are never shown here (data minimisation). */
@Injectable()
export class AdminListsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** GET /admin/users: by part of the username or display name; newest accounts first. */
  async users(q: string | undefined): Promise<AdminUserView[]> {
    const text = (q ?? '').replace(/^@/, '').trim();
    const rows = await this.prisma.user.findMany({
      where: text
        ? {
            OR: [
              { username: { contains: text, mode: 'insensitive' } },
              { profile: { displayName: { contains: text, mode: 'insensitive' } } },
            ],
          }
        : {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: ADMIN_USERS_MAX,
      select: { ...ownerSelect, emailVerifiedAt: true, createdAt: true },
    });
    return rows.map((row) => {
      const owner = toOwner(row);
      return {
        ...owner.author,
        status: row.status as AdminUserView['status'],
        roles: row.roles.map((r) => r.role as AdminUserView['roles'][number]),
        emailVerified: row.emailVerifiedAt !== null,
        createdAt: row.createdAt.toISOString(),
        isStaff: owner.staff,
      };
    });
  }

  /** GET /admin/audit-logs: newest first, optionally the history of one thing. */
  async auditLogs(query: {
    cursor?: string;
    limit?: number;
    targetId?: string;
  }): Promise<Page<AuditLogView>> {
    const size = pageSize(query.limit);
    const cursor = decodeCursor(query.cursor);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...(query.targetId ? { targetId: query.targetId } : {}),
        ...(cursor && {
          OR: [
            { createdAt: { lt: cursor.createdAt } },
            { createdAt: cursor.createdAt, id: { lt: cursor.id } },
          ],
        }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: size + 1,
      select: {
        id: true,
        action: true,
        targetType: true,
        targetId: true,
        reason: true,
        createdAt: true,
        actor: { select: { id: true, username: true } },
      },
    });
    return toPage(rows, size, (row) => ({
      id: row.id,
      actor: row.actor,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
