import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@itp/db';
import {
  SEARCH_ALL_PER_KIND,
  type SearchResults,
  type SearchType,
  type UserSearchItem,
} from '@itp/types';
import { AppsService } from '../apps/apps.service';
import { AppException } from '../common/api-exception.filter';
import { authorSelect, toAuthor } from '../content/author';
import { pageSize } from '../content/cursor';
import { PostsService } from '../content/posts.service';
import { TagsService } from '../content/tags.service';
import { PRISMA } from '../infra/infra.module';
import { buildPrefixQuery, containsPattern } from './search-query';

/** Deeper pages than this are refused: nobody reads them, and OFFSET makes them slow. */
const MAX_OFFSET = 1_000;

const EMPTY: SearchResults = {
  posts: [],
  questions: [],
  apps: [],
  users: [],
  tags: [],
  nextCursor: null,
};

function encodeOffset(type: SearchType, offset: number): string {
  return Buffer.from(`s|${type}|${offset}`, 'utf8').toString('base64url');
}

function decodeOffset(type: SearchType, raw: string | undefined): number {
  if (!raw) return 0;
  const [mark, kind, value, extra] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  const offset = Number(value);
  if (
    mark !== 's' ||
    kind !== type ||
    extra !== undefined ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > MAX_OFFSET
  ) {
    throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', { field: 'cursor' });
  }
  return offset;
}

interface Window {
  take: number;
  offset: number;
}

/**
 * GET /search: one box for posts, questions, apps, people and tags (B: `search` module).
 * PostgreSQL full-text search over stored search documents (GIN indexes); ranking reads the
 * stored document instead of rebuilding it per row. Only what a visitor may see.
 */
@Injectable()
export class SearchService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly posts: PostsService,
    private readonly apps: AppsService,
    private readonly tags: TagsService,
  ) {}

  async search(
    input: { q: string; type?: SearchType; cursor?: string; limit?: number },
    viewerId?: string,
  ): Promise<SearchResults> {
    const type = input.type ?? 'all';
    const text = input.q.trim();
    const tsquery = buildPrefixQuery(text);
    if (!tsquery) return { ...EMPTY };

    if (type === 'all') {
      const one = { take: SEARCH_ALL_PER_KIND, offset: 0 };
      const [posts, questions, apps, users, tags] = await Promise.all([
        this.postIds(tsquery, false, one),
        this.postIds(tsquery, true, one),
        this.appIds(tsquery, one),
        this.users(text, one),
        this.tags.search(text),
      ]);
      return {
        posts: await this.posts.summariesByIds(posts, viewerId),
        questions: await this.posts.summariesByIds(questions, viewerId),
        apps: await this.apps.summaries(apps),
        users,
        tags: tags.slice(0, SEARCH_ALL_PER_KIND),
        nextCursor: null,
      };
    }
    if (type === 'tags') return { ...EMPTY, tags: await this.tags.search(text) };

    const size = pageSize(input.limit);
    const offset = decodeOffset(type, input.cursor);
    const window = { take: size + 1, offset };
    const next = (count: number) =>
      count > size && offset + size <= MAX_OFFSET ? encodeOffset(type, offset + size) : null;

    if (type === 'users') {
      const users = await this.users(text, window);
      return { ...EMPTY, users: users.slice(0, size), nextCursor: next(users.length) };
    }
    if (type === 'apps') {
      const ids = await this.appIds(tsquery, window);
      return {
        ...EMPTY,
        apps: await this.apps.summaries(ids.slice(0, size)),
        nextCursor: next(ids.length),
      };
    }
    const ids = await this.postIds(tsquery, type === 'questions', window);
    const items = await this.posts.summariesByIds(ids.slice(0, size), viewerId);
    return { ...EMPTY, [type]: items, nextCursor: next(ids.length) };
  }

  /** Published posts of active authors, best match first (title counts more than body). */
  private async postIds(tsquery: string, questions: boolean, w: Window): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH q AS (SELECT to_tsquery('simple', ${tsquery}) AS query)
      SELECT p.id
      FROM posts p JOIN users u ON u.id = p.author_id, q
      WHERE p.status = 'published' AND u.status = 'active'
        AND ${questions ? Prisma.sql`p.type = 'question'` : Prisma.sql`p.type <> 'question'`}
        AND p.search_document @@ q.query
      ORDER BY ts_rank(p.search_document, q.query) DESC,
        p.created_at DESC, p.id DESC
      LIMIT ${w.take} OFFSET ${w.offset}`;
    return rows.map((r) => r.id);
  }

  /** Published apps of active owners. */
  private async appIds(tsquery: string, w: Window): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH q AS (SELECT to_tsquery('simple', ${tsquery}) AS query)
      SELECT a.id
      FROM apps a JOIN users u ON u.id = a.owner_id, q
      WHERE a.status = 'published' AND u.status = 'active'
        AND a.search_document @@ q.query
      ORDER BY ts_rank(a.search_document, q.query) DESC,
        a.published_at DESC NULLS LAST, a.id DESC
      LIMIT ${w.take} OFFSET ${w.offset}`;
    return rows.map((r) => r.id);
  }

  /**
   * People by part of their username or display name (trigram indexes). Only active accounts
   * with a verified email; emails are never searched or shown.
   */
  private async users(text: string, w: Window): Promise<UserSearchItem[]> {
    const name = text.replace(/^@/, '').trim().slice(0, 80);
    if (name.length === 0) return [];
    const pattern = containsPattern(name);
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT u.id
      FROM users u LEFT JOIN profiles pr ON pr.user_id = u.id
      WHERE u.status = 'active' AND u.email_verified_at IS NOT NULL
        AND (u.username::text ILIKE ${pattern} OR pr.display_name ILIKE ${pattern})
      ORDER BY (u.username = ${name}::citext) DESC,
        greatest(similarity(u.username::text, ${name}),
                 similarity(coalesce(pr.display_name, ''), ${name})) DESC,
        u.id
      LIMIT ${w.take} OFFSET ${w.offset}`;
    if (rows.length === 0) return [];
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      select: { ...authorSelect, profile: { select: { displayName: true, skills: true } } },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.flatMap((r) => {
      const user = byId.get(r.id);
      return user ? [{ ...toAuthor(user), skills: user.profile?.skills ?? [] }] : [];
    });
  }
}
