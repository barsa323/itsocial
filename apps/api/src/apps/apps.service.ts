import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isUniqueViolation, Prisma, type PrismaClient } from '@itp/db';
import type { AppDetail, AppSort, AppSummary, Page } from '@itp/types';
import type { AuthContext } from '../auth/access.decorators';
import { AppException } from '../common/api-exception.filter';
import { pageSize } from '../content/cursor';
import { PRISMA } from '../infra/infra.module';
import { appOwnerSelect, type AppRow, isModerator, toAppSummary, toVersionView } from './app-views';
import type { CreateAppDto, ListAppsQueryDto, UpdateAppDto } from './apps.dto';

/** Words that would read as pages rather than apps under /apps/. */
const RESERVED_SLUGS = new Set(['new', 'mine', 'edit', 'admin', 'api', 'publish', 'search']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const appSelect = {
  id: true,
  slug: true,
  name: true,
  summary: true,
  description: true,
  category: true,
  status: true,
  ownerId: true,
  createdAt: true,
  updatedAt: true,
  publishedAt: true,
  owner: { select: appOwnerSelect },
} as const;

const fileSelect = {
  id: true,
  platform: true,
  fileName: true,
  fileType: true,
  size: true,
  externalUrl: true,
  sha256: true,
  scanStatus: true,
  scanResult: true,
  publicKey: true,
  downloadsSuspended: true,
  rescanResult: true,
  rescannedAt: true,
  createdAt: true,
} as const;

export const versionSelect = {
  id: true,
  version: true,
  changelog: true,
  scanStatus: true,
  rejectCode: true,
  rejectReason: true,
  reviewedAt: true,
  createdAt: true,
  submittedAt: true,
  publishedAt: true,
  files: { select: fileSelect, orderBy: { platform: 'asc' } },
} as const;

/** Position in the catalogue: (published_at or download count, id). Opaque to clients. */
function encodeAppCursor(sort: AppSort, value: string | number, id: string): string {
  return Buffer.from(`${sort}|${value}|${id}`, 'utf8').toString('base64url');
}

function decodeAppCursor(
  sort: AppSort,
  raw: string | undefined,
): { value: Date | number; id: string } | null {
  if (!raw) return null;
  const [kind, value, id, extra] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  const invalid = () =>
    new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', { field: 'cursor' });
  if (kind !== sort || extra !== undefined || !id || !UUID.test(id) || value === undefined) {
    throw invalid();
  }
  if (sort === 'new') {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw invalid();
    return { value: date, id };
  }
  const count = Number(value);
  if (!Number.isInteger(count) || count < 0) throw invalid();
  return { value: count, id };
}

/** Escapes % _ and \ so user text is matched literally by ILIKE. */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

@Injectable()
export class AppsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Different signed-in users who downloaded any file of each app. */
  async downloadUsers(appIds: string[]): Promise<Map<string, number>> {
    if (appIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<{ app_id: string; n: number }[]>`
      SELECT v.app_id, COUNT(DISTINCT d.user_id)::int AS n
      FROM downloads d
      JOIN app_files f ON f.id = d.file_id
      JOIN app_versions v ON v.id = f.version_id
      WHERE v.app_id = ANY(${appIds}::uuid[])
      GROUP BY v.app_id`;
    return new Map(rows.map((r) => [r.app_id, r.n]));
  }

  /** Summaries in the order of `ids`, with the newest published version of each. */
  async summaries(ids: string[]): Promise<AppSummary[]> {
    if (ids.length === 0) return [];
    const [apps, counts] = await Promise.all([
      this.prisma.app.findMany({
        where: { id: { in: ids } },
        select: {
          ...appSelect,
          versions: {
            where: { scanStatus: 'published' },
            orderBy: { publishedAt: 'desc' },
            take: 1,
            select: { version: true, files: { select: { platform: true } } },
          },
        },
      }),
      this.downloadUsers(ids),
    ]);
    const byId = new Map(apps.map((a) => [a.id, a]));
    return ids.flatMap((id) => {
      const app = byId.get(id);
      return app ? [toAppSummary(app, app.versions[0] ?? null, counts.get(id) ?? 0)] : [];
    });
  }

  /** GET /apps: published apps of active owners. */
  async list(query: ListAppsQueryDto): Promise<Page<AppSummary>> {
    const sort: AppSort = query.sort ?? 'new';
    const size = pageSize(query.limit);
    const cursor = decodeAppCursor(sort, query.cursor);

    const filters: Prisma.Sql[] = [
      Prisma.sql`a.status = 'published'`,
      Prisma.sql`u.status = 'active'`,
    ];
    if (query.category) filters.push(Prisma.sql`a.category = ${query.category}`);
    if (query.q) {
      const pattern = likePattern(query.q);
      filters.push(Prisma.sql`(a.name ILIKE ${pattern} OR a.summary ILIKE ${pattern})`);
    }

    let rows: { id: string; key: Date | number }[];
    if (sort === 'new') {
      if (cursor) {
        filters.push(
          Prisma.sql`(a.published_at, a.id) < (${cursor.value as Date}, ${cursor.id}::uuid)`,
        );
      }
      rows = await this.prisma.$queryRaw`
        SELECT a.id, a.published_at AS key
        FROM apps a JOIN users u ON u.id = a.owner_id
        WHERE ${Prisma.join(filters, ' AND ')}
        ORDER BY a.published_at DESC, a.id DESC
        LIMIT ${size + 1}`;
    } else {
      if (cursor) {
        filters.push(
          Prisma.sql`(COALESCE(c.n, 0), a.id) < (${cursor.value as number}, ${cursor.id}::uuid)`,
        );
      }
      rows = await this.prisma.$queryRaw`
        WITH c AS (
          SELECT v.app_id, COUNT(DISTINCT d.user_id)::int AS n
          FROM downloads d
          JOIN app_files f ON f.id = d.file_id
          JOIN app_versions v ON v.id = f.version_id
          GROUP BY v.app_id
        )
        SELECT a.id, COALESCE(c.n, 0) AS key
        FROM apps a JOIN users u ON u.id = a.owner_id LEFT JOIN c ON c.app_id = a.id
        WHERE ${Prisma.join(filters, ' AND ')}
        ORDER BY COALESCE(c.n, 0) DESC, a.id DESC
        LIMIT ${size + 1}`;
    }

    const page = rows.slice(0, size);
    const last = page.at(-1);
    return {
      items: await this.summaries(page.map((r) => r.id)),
      nextCursor:
        rows.length > size && last
          ? encodeAppCursor(
              sort,
              last.key instanceof Date ? last.key.toISOString() : Number(last.key),
              last.id,
            )
          : null,
    };
  }

  /** GET /me/apps: the caller's own apps, newest first. */
  async mine(userId: string): Promise<AppSummary[]> {
    const apps = await this.prisma.app.findMany({
      where: { ownerId: userId, status: { not: 'removed' } },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return this.summaries(apps.map((a) => a.id));
  }

  async create(userId: string, dto: CreateAppDto): Promise<AppDetail> {
    if (RESERVED_SLUGS.has(dto.slug)) throw new AppException(HttpStatus.CONFLICT, 'SLUG_RESERVED');
    try {
      await this.prisma.app.create({
        data: {
          ownerId: userId,
          slug: dto.slug,
          name: dto.name,
          summary: dto.summary,
          category: dto.category,
          description: dto.description ?? '',
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(HttpStatus.CONFLICT, 'SLUG_TAKEN', {}, { cause: error });
      }
      throw error;
    }
    return this.detail(dto.slug, { userId, roles: [] });
  }

  /**
   * GET /apps/{slug}. A published app of an active owner is public. A draft is shown only to
   * its owner and to moderators; to everyone else it does not exist. An app a moderator removed
   * is shown only to moderators, so they can judge it and restore it.
   */
  async detail(slug: string, viewer?: Pick<AuthContext, 'userId' | 'roles'>): Promise<AppDetail> {
    const app = await this.prisma.app.findUnique({
      where: { slug },
      select: { ...appSelect, versions: { select: versionSelect, orderBy: { createdAt: 'desc' } } },
    });
    const moderator = isModerator(viewer?.roles);
    if (!app || (app.status === 'removed' && !moderator))
      throw new AppException(HttpStatus.NOT_FOUND, 'APP_NOT_FOUND');
    const isOwner = viewer?.userId === app.ownerId;
    const privileged = isOwner || moderator;
    const isPublic = app.status === 'published' && app.owner.status === 'active';
    if (!isPublic && !privileged) throw new AppException(HttpStatus.NOT_FOUND, 'APP_NOT_FOUND');

    const visible = privileged
      ? app.versions
      : app.versions.filter((v) => v.scanStatus === 'published');
    const published = app.versions
      .filter((v) => v.scanStatus === 'published')
      .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
    const counts = await this.downloadUsers([app.id]);
    return {
      ...toAppSummary(app as AppRow, published[0] ?? null, counts.get(app.id) ?? 0),
      description: app.description,
      createdAt: app.createdAt.toISOString(),
      updatedAt: app.updatedAt.toISOString(),
      versions: visible.map((v) => toVersionView(v, app as AppRow, privileged, moderator)),
      viewerIsOwner: isOwner,
    };
  }

  /** PATCH /apps/{slug}: owner only. The slug never changes. */
  async update(slug: string, auth: AuthContext, dto: UpdateAppDto): Promise<AppDetail> {
    const app = await this.prisma.app.findUnique({
      where: { slug },
      select: { id: true, ownerId: true, status: true },
    });
    if (!app || app.status === 'removed')
      throw new AppException(HttpStatus.NOT_FOUND, 'APP_NOT_FOUND');
    if (app.ownerId !== auth.userId) throw new AppException(HttpStatus.FORBIDDEN, 'NOT_APP_OWNER');
    await this.prisma.app.update({
      where: { id: app.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.summary !== undefined ? { summary: dto.summary } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
      },
    });
    return this.detail(slug, auth);
  }
}
