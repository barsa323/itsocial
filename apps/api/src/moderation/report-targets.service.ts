import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@itp/db';
import type { AuthorSummary, ReportTargetSummary, ReportTargetType, Role } from '@itp/types';
import { type AppRow, isModerator, toVersionView } from '../apps/app-views';
import { versionSelect } from '../apps/apps.service';
import { AppException } from '../common/api-exception.filter';
import { makeExcerpt } from '../content/excerpt';
import { TargetsService } from '../content/targets.service';
import { PRISMA } from '../infra/infra.module';

/** The person behind a reported thing, with every role (to know whether they are staff). */
export const ownerSelect = {
  id: true,
  username: true,
  status: true,
  profile: { select: { displayName: true } },
  roles: { select: { role: true } },
} as const;

export interface OwnerRow {
  id: string;
  username: string;
  status: string;
  profile: { displayName: string } | null;
  roles: { role: string }[];
}

export function toOwner(row: OwnerRow): { author: AuthorSummary; staff: boolean } {
  const roles = row.roles.map((r) => r.role as Role);
  return {
    author: {
      id: row.id,
      username: row.username,
      displayName: row.profile?.displayName ?? row.username,
      verifiedDeveloper: roles.includes('verified_developer'),
    },
    staff: isModerator(roles),
  };
}

export const targetKey = (type: string, id: string) => `${type}:${id}`;

function postHref(post: { id: string; type: string; status: string }): string | null {
  if (post.status !== 'published') return null;
  return `${post.type === 'question' ? '/questions' : '/posts'}/${post.id}`;
}

function missing(type: ReportTargetType, id: string): ReportTargetSummary {
  return {
    type,
    id,
    exists: false,
    title: '',
    excerpt: '',
    status: 'missing',
    owner: null,
    ownerIsStaff: false,
    href: null,
  };
}

/** Finds what reports point at: for members (only visible things) and for moderators (all). */
@Injectable()
export class ReportTargetsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly content: TargetsService,
  ) {}

  /**
   * The owner of a thing a member may report: only what they can see right now (published,
   * by an active account). Anything else is reported as not found.
   */
  async visibleOwner(type: ReportTargetType, id: string): Promise<string> {
    const notFound = () => new AppException(HttpStatus.NOT_FOUND, 'REPORT_TARGET_NOT_FOUND');
    if (type === 'post' || type === 'answer' || type === 'comment') {
      try {
        return (await this.content.resolve(type, id)).authorId;
      } catch (error) {
        if (error instanceof AppException && error.getStatus() === 404) throw notFound();
        throw error;
      }
    }
    if (type === 'app') {
      const app = await this.prisma.app.findFirst({
        where: { id, status: 'published', owner: { status: 'active' } },
        select: { ownerId: true },
      });
      if (!app) throw notFound();
      return app.ownerId;
    }
    const user = await this.prisma.user.findFirst({
      where: { id, status: 'active', emailVerifiedAt: { not: null } },
      select: { id: true },
    });
    if (!user) throw notFound();
    return user.id;
  }

  /** Summaries for the moderator panel, whatever state the things are in now. */
  async summaries(
    targets: { type: ReportTargetType; id: string }[],
  ): Promise<Map<string, ReportTargetSummary>> {
    const ids = (type: ReportTargetType) => [
      ...new Set(targets.filter((t) => t.type === type).map((t) => t.id)),
    ];
    const found = new Map<string, ReportTargetSummary>();
    const parts = await Promise.all([
      this.posts(ids('post')),
      this.answers(ids('answer')),
      this.comments(ids('comment')),
      this.apps(ids('app')),
      this.users(ids('user')),
    ]);
    for (const list of parts) for (const s of list) found.set(targetKey(s.type, s.id), s);
    for (const t of targets) {
      if (!found.has(targetKey(t.type, t.id)))
        found.set(targetKey(t.type, t.id), missing(t.type, t.id));
    }
    return found;
  }

  async summary(type: ReportTargetType, id: string): Promise<ReportTargetSummary> {
    return (await this.summaries([{ type, id }])).get(targetKey(type, id))!;
  }

  private async posts(ids: string[]): Promise<ReportTargetSummary[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.post.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        type: true,
        title: true,
        excerpt: true,
        status: true,
        author: { select: ownerSelect },
      },
    });
    return rows.map((row) => {
      const owner = toOwner(row.author);
      return {
        type: 'post',
        id: row.id,
        exists: true,
        title: row.title,
        excerpt: row.excerpt,
        status: row.status,
        owner: owner.author,
        ownerIsStaff: owner.staff,
        href: row.author.status === 'active' ? postHref(row) : null,
      };
    });
  }

  private async answers(ids: string[]): Promise<ReportTargetSummary[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.answer.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        body: true,
        status: true,
        post: { select: { id: true, type: true, title: true, status: true } },
        author: { select: ownerSelect },
      },
    });
    return rows.map((row) => {
      const owner = toOwner(row.author);
      return {
        type: 'answer',
        id: row.id,
        exists: true,
        title: row.post.title,
        excerpt: makeExcerpt(row.body),
        status: row.status,
        owner: owner.author,
        ownerIsStaff: owner.staff,
        href: postHref(row.post),
      };
    });
  }

  private async comments(ids: string[]): Promise<ReportTargetSummary[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.comment.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        body: true,
        status: true,
        targetType: true,
        targetId: true,
        author: { select: ownerSelect },
      },
    });
    const postSelect = { id: true, type: true, title: true, status: true } as const;
    const [posts, answers] = await Promise.all([
      this.prisma.post.findMany({
        where: { id: { in: rows.filter((r) => r.targetType === 'post').map((r) => r.targetId) } },
        select: postSelect,
      }),
      this.prisma.answer.findMany({
        where: { id: { in: rows.filter((r) => r.targetType === 'answer').map((r) => r.targetId) } },
        select: { id: true, post: { select: postSelect } },
      }),
    ]);
    const parent = new Map<string, (typeof posts)[number]>([
      ...posts.map((p) => [`post:${p.id}`, p] as const),
      ...answers.map((a) => [`answer:${a.id}`, a.post] as const),
    ]);
    return rows.map((row) => {
      const owner = toOwner(row.author);
      const post = parent.get(`${row.targetType}:${row.targetId}`);
      return {
        type: 'comment',
        id: row.id,
        exists: true,
        title: post?.title ?? '',
        excerpt: makeExcerpt(row.body),
        status: row.status,
        owner: owner.author,
        ownerIsStaff: owner.staff,
        href: post ? postHref(post) : null,
      };
    });
  }

  private async apps(ids: string[]): Promise<ReportTargetSummary[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.app.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        slug: true,
        name: true,
        summary: true,
        status: true,
        owner: { select: ownerSelect },
        versions: {
          where: { scanStatus: { in: ['published', 'taken_down'] } },
          orderBy: { createdAt: 'desc' },
          select: versionSelect,
        },
      },
    });
    return rows.map((row) => {
      const owner = toOwner(row.owner);
      // toVersionView reads only the app's and owner's status (for "downloadable").
      const appForViews = { status: row.status, owner: { status: row.owner.status } } as AppRow;
      return {
        type: 'app',
        id: row.id,
        exists: true,
        title: row.name,
        excerpt: row.summary,
        status: row.status,
        owner: owner.author,
        ownerIsStaff: owner.staff,
        href: `/apps/${row.slug}`,
        versions: row.versions.map((v) => toVersionView(v, appForViews, true, true)),
      };
    });
  }

  private async users(ids: string[]): Promise<ReportTargetSummary[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { ...ownerSelect, profile: { select: { displayName: true, bio: true } } },
    });
    return rows.map((row) => {
      const owner = toOwner(row);
      return {
        type: 'user',
        id: row.id,
        exists: true,
        title: owner.author.displayName,
        excerpt: row.profile?.bio ?? '',
        status: row.status,
        owner: owner.author,
        ownerIsStaff: owner.staff,
        href: row.status === 'active' ? `/u/${row.username}` : null,
      };
    });
  }
}
