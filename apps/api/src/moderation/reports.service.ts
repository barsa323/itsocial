import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isUniqueViolation, Prisma, type PrismaClient } from '@itp/db';
import type {
  Page,
  ReportCloseStatus,
  ReportGroup,
  ReportListStatus,
  ReportReason,
  ReportStatus,
  ReportTargetType,
  ReportView,
} from '@itp/types';
import type { AuthContext } from '../auth/access.decorators';
import { AuditService } from '../audit/audit.module';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { authorSelect, toAuthor } from '../content/author';
import { decodeCursor, encodeCursor } from '../content/cursor';
import { PRISMA } from '../infra/infra.module';
import { NotificationsService } from '../notifications/notifications.service';
import type { CreateReportDto } from './moderation.dto';
import { ReportTargetsService, targetKey } from './report-targets.service';

/** Groups (open) or reports (closed) per page of the moderator panel. */
const ADMIN_PAGE = 50;

const reportSelect = {
  id: true,
  targetType: true,
  targetId: true,
  reason: true,
  details: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
  resolution: true,
  reporter: { select: authorSelect },
  resolvedBy: { select: authorSelect },
} as const;

type ReportRow = Prisma.ReportGetPayload<{ select: typeof reportSelect }>;

function toReportView(row: ReportRow): ReportView {
  return {
    id: row.id,
    reason: row.reason as ReportReason,
    details: row.details,
    status: row.status as ReportStatus,
    reporter: toAuthor(row.reporter),
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolvedBy: row.resolvedBy ? toAuthor(row.resolvedBy) : null,
    resolution: row.resolution,
  };
}

@Injectable()
export class ReportsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly targets: ReportTargetsService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * POST /reports (member). Only things the reporter can see, never their own. A report
   * changes nothing by itself (approval item 7): it waits for a moderator. One person has at
   * most one open report per thing, so reporting again does not make a report heavier.
   */
  async create(auth: AuthContext, dto: CreateReportDto): Promise<{ id: string; status: 'open' }> {
    await this.limiter.consume(`report:user:${auth.userId}`, 20, 60 * 60);
    const ownerId = await this.targets.visibleOwner(dto.targetType, dto.targetId);
    if (ownerId === auth.userId) throw new AppException(HttpStatus.FORBIDDEN, 'CANNOT_REPORT_OWN');
    try {
      const report = await this.prisma.report.create({
        data: {
          reporterId: auth.userId,
          targetType: dto.targetType,
          targetId: dto.targetId,
          reason: dto.reason,
          details: dto.details ?? '',
        },
        select: { id: true },
      });
      return { id: report.id, status: 'open' };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(HttpStatus.CONFLICT, 'REPORT_ALREADY_OPEN', {}, { cause: error });
      }
      throw error;
    }
  }

  /**
   * GET /admin/reports. open: things with open reports, the longest waiting first, each with
   * all its open reports. closed: the latest decisions, grouped by thing within the page.
   */
  async list(query: { status?: ReportListStatus; cursor?: string }): Promise<Page<ReportGroup>> {
    return query.status === 'closed' ? this.closed(query.cursor) : this.open(query.cursor);
  }

  private async open(rawCursor: string | undefined): Promise<Page<ReportGroup>> {
    const cursor = decodeCursor(rawCursor);
    const groups = await this.prisma.$queryRaw<
      { target_type: ReportTargetType; target_id: string; first: Date }[]
    >`
      SELECT target_type::text AS target_type, target_id, min(created_at) AS first
      FROM reports
      WHERE status = 'open'
      GROUP BY target_type, target_id
      ${cursor ? Prisma.sql`HAVING (min(created_at), target_id) > (${cursor.createdAt}, ${cursor.id}::uuid)` : Prisma.empty}
      ORDER BY first ASC, target_id ASC
      LIMIT ${ADMIN_PAGE + 1}`;
    const page = groups.slice(0, ADMIN_PAGE);
    if (page.length === 0) return { items: [], nextCursor: null };

    const reports = await this.prisma.report.findMany({
      where: {
        status: 'open',
        OR: page.map((g) => ({ targetType: g.target_type, targetId: g.target_id })),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: reportSelect,
    });
    const items = await this.group(
      page.map((g) => ({ type: g.target_type, id: g.target_id })),
      reports,
    );
    const last = page.at(-1)!;
    return {
      items,
      nextCursor:
        groups.length > ADMIN_PAGE
          ? encodeCursor({ createdAt: last.first, id: last.target_id })
          : null,
    };
  }

  private async closed(rawCursor: string | undefined): Promise<Page<ReportGroup>> {
    const cursor = decodeCursor(rawCursor);
    const rows = await this.prisma.report.findMany({
      where: {
        status: { not: 'open' },
        ...(cursor && {
          OR: [
            { resolvedAt: { lt: cursor.createdAt } },
            { resolvedAt: cursor.createdAt, id: { lt: cursor.id } },
          ],
        }),
      },
      orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
      take: ADMIN_PAGE + 1,
      select: reportSelect,
    });
    const page = rows.slice(0, ADMIN_PAGE);
    const order: { type: ReportTargetType; id: string }[] = [];
    const seen = new Set<string>();
    for (const r of page) {
      const key = targetKey(r.targetType, r.targetId);
      if (!seen.has(key)) {
        seen.add(key);
        order.push({ type: r.targetType as ReportTargetType, id: r.targetId });
      }
    }
    const last = page.at(-1);
    return {
      items: await this.group(order, page),
      nextCursor:
        rows.length > ADMIN_PAGE && last?.resolvedAt
          ? encodeCursor({ createdAt: last.resolvedAt, id: last.id })
          : null,
    };
  }

  private async group(
    order: { type: ReportTargetType; id: string }[],
    reports: ReportRow[],
  ): Promise<ReportGroup[]> {
    const summaries = await this.targets.summaries(order);
    const byTarget = new Map<string, ReportView[]>();
    for (const row of reports) {
      const key = targetKey(row.targetType, row.targetId);
      byTarget.set(key, [...(byTarget.get(key) ?? []), toReportView(row)]);
    }
    return order.map((t) => ({
      target: summaries.get(targetKey(t.type, t.id))!,
      reports: byTarget.get(targetKey(t.type, t.id)) ?? [],
    }));
  }

  /**
   * PATCH /admin/reports/{id}: closes every open report about the same thing at once, with
   * the moderator's note, writes the decision to audit_logs and tells each reporter the
   * outcome (not the note). Dismissing reports about an app whose downloads are still
   * suspended is refused (approval item 7: an unfounded report must not leave the flag on).
   */
  async close(
    auth: AuthContext,
    id: string,
    input: { status: ReportCloseStatus; reason: string },
  ): Promise<{ closed: number }> {
    const report = await this.prisma.report.findUnique({
      where: { id },
      select: { targetType: true, targetId: true, status: true },
    });
    if (!report) throw new AppException(HttpStatus.NOT_FOUND, 'REPORT_NOT_FOUND');
    if (report.status !== 'open') {
      throw new AppException(HttpStatus.CONFLICT, 'REPORT_ALREADY_CLOSED');
    }
    const type = report.targetType as ReportTargetType;
    const target = await this.targets.summary(type, report.targetId);
    if (target.owner?.id === auth.userId) {
      throw new AppException(HttpStatus.FORBIDDEN, 'CANNOT_MODERATE_OWN');
    }
    if (input.status === 'dismissed' && type === 'app') {
      const suspended = await this.prisma.appFile.count({
        where: {
          downloadsSuspended: true,
          version: { appId: report.targetId, scanStatus: 'published' },
        },
      });
      if (suspended > 0) throw new AppException(HttpStatus.CONFLICT, 'DOWNLOADS_STILL_SUSPENDED');
    }

    const closed = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; reporter_id: string }[]>`
        UPDATE reports
        SET status = ${input.status}::report_status, resolved_by_id = ${auth.userId}::uuid,
          resolved_at = now(), resolution = ${input.reason}
        WHERE target_type = ${type}::report_target_type AND target_id = ${report.targetId}::uuid
          AND status = 'open'
        RETURNING id, reporter_id`;
      if (rows.length === 0) throw new AppException(HttpStatus.CONFLICT, 'REPORT_ALREADY_CLOSED');
      await this.audit.record(
        {
          actorId: auth.userId,
          action: `report.${input.status}`,
          targetType: type,
          targetId: report.targetId,
          reason: input.reason,
        },
        tx,
      );
      await this.notifications.create(
        rows.map((row) => ({
          userId: row.reporter_id,
          kind: 'report_resolved' as const,
          targetType: 'report',
          targetId: row.id,
          data: { outcome: input.status, ...(target.title ? { title: target.title } : {}) },
        })),
        tx,
      );
      return rows.length;
    });
    return { closed };
  }
}
