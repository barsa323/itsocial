import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@itp/db';
import type { Page, PostDetail, PostSummary, PostType, TagSummary } from '@itp/types';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { PRISMA } from '../infra/infra.module';
import { activeAuthor, authorSelect, toAuthor } from './author';
import { type Cursor, decodeCursor, pageSize, toPage } from './cursor';
import { makeExcerpt } from './excerpt';
import { ImagesService } from './images.service';
import { ReactionsService } from './reactions.service';
import { normalizeTags } from './tags';

const postSelect = {
  id: true,
  type: true,
  title: true,
  excerpt: true,
  authorId: true,
  answerCount: true,
  commentCount: true,
  likeCount: true,
  createdAt: true,
  editedAt: true,
  author: { select: authorSelect },
  answers: {
    where: { isAccepted: true, status: 'published' as const },
    select: { id: true },
    take: 1,
  },
} as const;

type PostRow = Prisma.PostGetPayload<{ select: typeof postSelect }>;

export interface PostFilter {
  type?: PostType;
  tagName?: string;
  authorUsername?: string;
  unanswered?: boolean;
  /** "Following" tab: posts by this user, by people they follow, or with tags they follow. */
  followedBy?: string;
}

export interface PostInput {
  type: PostType;
  title: string;
  body: string;
  tags?: string[];
  /** In display order. On update, given means "replace them all"; left out keeps them. */
  images?: { id: string; alt?: string }[];
}

type Tx = Prisma.TransactionClient;

@Injectable()
export class PostsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly limiter: RateLimiter,
    private readonly reactions: ReactionsService,
    private readonly images: ImagesService,
  ) {}

  // ------------------------------------------------------------------ reading

  async list(
    filter: PostFilter,
    query: { cursor?: string; limit?: number },
    viewerId?: string,
  ): Promise<Page<PostSummary>> {
    const size = pageSize(query.limit);
    const cursor = decodeCursor(query.cursor);

    let tagId: string | undefined;
    if (filter.tagName !== undefined) {
      const tag = await this.prisma.tag.findUnique({
        where: { name: filter.tagName.toLowerCase() },
      });
      if (!tag) return { items: [], nextCursor: null };
      tagId = tag.id;
    }
    let authorId: string | undefined;
    if (filter.authorUsername !== undefined) {
      const author = await this.prisma.user.findUnique({
        where: { username: filter.authorUsername.toLowerCase() },
        select: { id: true },
      });
      if (!author) return { items: [], nextCursor: null };
      authorId = author.id;
    }

    const ids = await this.pageIds({ ...filter, tagId, authorId }, cursor, size + 1);
    const rows = await this.hydrate(ids.map((r) => r.id));
    const decorate = await this.decorator(rows, viewerId);
    return toPage(rows, size, decorate);
  }

  async get(id: string, viewerId?: string): Promise<PostDetail> {
    const row = await this.prisma.post.findFirst({
      where: { id, status: 'published', ...activeAuthor },
      select: { ...postSelect, body: true },
    });
    if (!row) throw new AppException(HttpStatus.NOT_FOUND, 'POST_NOT_FOUND');
    const isAuthor = row.authorId === viewerId;
    // The author also sees, on the post's own page, images still being scanned or refused.
    const decorate = await this.decorator([row], viewerId, isAuthor ? row.authorId : undefined);
    return { ...decorate(row), body: row.body, viewerIsAuthor: isAuthor };
  }

  /** Summaries in the order of `ids` (search results, already filtered for visibility). */
  async summariesByIds(ids: string[], viewerId?: string): Promise<PostSummary[]> {
    const rows = await this.hydrate(ids);
    const decorate = await this.decorator(rows, viewerId);
    return rows.map(decorate);
  }

  /**
   * One SQL query picks the ids of the page; the rows are then loaded with Prisma. Filters on
   * tags and follows are subqueries, so a page costs the same however many follows there are.
   */
  private pageIds(
    f: PostFilter & { tagId?: string; authorId?: string },
    cursor: Cursor | null,
    take: number,
  ): Promise<{ id: string }[]> {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`p.status = 'published'`,
      Prisma.sql`u.status = 'active'`,
    ];
    if (f.type) conditions.push(Prisma.sql`p.type = ${f.type}::post_type`);
    if (f.authorId) conditions.push(Prisma.sql`p.author_id = ${f.authorId}::uuid`);
    if (f.unanswered) conditions.push(Prisma.sql`p.answer_count = 0`);
    if (f.tagId) {
      conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM taggings t
        WHERE t.target_type = 'post' AND t.target_id = p.id AND t.tag_id = ${f.tagId}::uuid)`);
    }
    if (f.followedBy) {
      const viewer = f.followedBy;
      conditions.push(Prisma.sql`(
        p.author_id = ${viewer}::uuid
        OR p.author_id IN (SELECT fu.target_id FROM follows fu
          WHERE fu.follower_id = ${viewer}::uuid AND fu.target_type = 'user')
        OR EXISTS (SELECT 1 FROM taggings t JOIN follows ft
          ON ft.target_id = t.tag_id AND ft.target_type = 'tag' AND ft.follower_id = ${viewer}::uuid
          WHERE t.target_type = 'post' AND t.target_id = p.id)
      )`);
    }
    if (cursor) {
      conditions.push(Prisma.sql`(p.created_at, p.id) < (${cursor.createdAt}, ${cursor.id}::uuid)`);
    }
    return this.prisma.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM posts p JOIN users u ON u.id = p.author_id
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ${take}`;
  }

  private async hydrate(ids: string[]): Promise<PostRow[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.post.findMany({
      where: { id: { in: ids } },
      select: postSelect,
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => byId.get(id)).filter((r): r is PostRow => r !== undefined);
  }

  /** Loads tags, images and the viewer's likes for a set of posts, then maps rows to summaries. */
  private async decorator(
    rows: PostRow[],
    viewerId?: string,
    imageOwnerId?: string,
  ): Promise<(row: PostRow) => PostSummary> {
    const ids = rows.map((r) => r.id);
    const [tags, images, liked] = await Promise.all([
      this.tagsFor(ids),
      this.images.forPosts(ids, imageOwnerId),
      viewerId ? this.reactions.likedSet(viewerId, 'post', ids) : Promise.resolve(null),
    ]);
    return (row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      excerpt: row.excerpt,
      author: toAuthor(row.author),
      tags: tags.get(row.id) ?? [],
      answerCount: row.answerCount,
      commentCount: row.commentCount,
      likeCount: row.likeCount,
      hasAcceptedAnswer: row.answers.length > 0,
      createdAt: row.createdAt.toISOString(),
      editedAt: row.editedAt?.toISOString() ?? null,
      images: images.get(row.id) ?? [],
      ...(liked ? { viewerLiked: liked.has(row.id) } : {}),
    });
  }

  private async tagsFor(postIds: string[]): Promise<Map<string, TagSummary[]>> {
    const map = new Map<string, TagSummary[]>();
    if (postIds.length === 0) return map;
    const taggings = await this.prisma.tagging.findMany({
      where: { targetType: 'post', targetId: { in: postIds } },
      select: { targetId: true, tag: { select: { id: true, name: true } } },
      orderBy: { tag: { name: 'asc' } },
    });
    for (const t of taggings) {
      const list = map.get(t.targetId) ?? [];
      list.push(t.tag);
      map.set(t.targetId, list);
    }
    return map;
  }

  // ------------------------------------------------------------------ writing

  async create(authorId: string, input: PostInput): Promise<PostDetail> {
    const tags = normalizeTags(input.tags ?? []);
    await this.limiter.consume(`post:user:${authorId}`, 10, 60 * 60);
    const post = await this.prisma.$transaction(async (tx) => {
      const created = await tx.post.create({
        data: {
          authorId,
          type: input.type,
          title: input.title.trim(),
          body: input.body,
          excerpt: makeExcerpt(input.body),
        },
        select: { id: true },
      });
      await this.setTags(tx, created.id, tags);
      if (input.images?.length) {
        await this.images.setPostImages(tx, authorId, created.id, input.images);
      }
      return created;
    });
    return this.get(post.id, authorId);
  }

  /** Only the author edits. The type stays: an answered question must not become a blog post. */
  async update(
    id: string,
    viewerId: string,
    input: Partial<Omit<PostInput, 'type'>>,
  ): Promise<PostDetail> {
    await this.requireOwnPost(id, viewerId);
    const tags = input.tags === undefined ? undefined : normalizeTags(input.tags);
    await this.prisma.$transaction(async (tx) => {
      await tx.post.update({
        where: { id },
        data: {
          ...(input.title !== undefined && { title: input.title.trim() }),
          ...(input.body !== undefined && { body: input.body, excerpt: makeExcerpt(input.body) }),
          editedAt: new Date(),
        },
      });
      if (tags !== undefined) await this.setTags(tx, id, tags);
      if (input.images !== undefined) {
        await this.images.setPostImages(tx, viewerId, id, input.images);
      }
    });
    return this.get(id, viewerId);
  }

  /** Soft delete: the row stays for moderation (step 5) but nobody can read it any more. */
  async remove(id: string, viewerId: string): Promise<void> {
    await this.requireOwnPost(id, viewerId);
    await this.prisma.$transaction([
      this.prisma.post.update({ where: { id }, data: { status: 'deleted' } }),
      this.prisma.tagging.deleteMany({ where: { targetType: 'post', targetId: id } }),
    ]);
  }

  private async requireOwnPost(id: string, viewerId: string): Promise<void> {
    const post = await this.prisma.post.findFirst({
      where: { id, status: 'published', ...activeAuthor },
      select: { authorId: true },
    });
    if (!post) throw new AppException(HttpStatus.NOT_FOUND, 'POST_NOT_FOUND');
    if (post.authorId !== viewerId)
      throw new AppException(HttpStatus.FORBIDDEN, 'NOT_CONTENT_OWNER');
  }

  private async setTags(tx: Tx, postId: string, names: string[]): Promise<void> {
    await tx.tagging.deleteMany({ where: { targetType: 'post', targetId: postId } });
    if (names.length === 0) return;
    // Parallel posts may create the same new tag: skipDuplicates makes that harmless.
    await tx.tag.createMany({ data: names.map((name) => ({ name })), skipDuplicates: true });
    const tags = await tx.tag.findMany({ where: { name: { in: names } }, select: { id: true } });
    await tx.tagging.createMany({
      data: tags.map((t) => ({ tagId: t.id, targetType: 'post' as const, targetId: postId })),
    });
  }
}
