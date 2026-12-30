import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@itp/db';
import type { TagView } from '@itp/types';
import { AppException } from '../common/api-exception.filter';
import { PRISMA } from '../infra/infra.module';

interface TagCountRow {
  id: string;
  name: string;
  post_count: bigint;
}

const toView = (r: TagCountRow): TagView => ({
  id: r.id,
  name: r.name,
  postCount: Number(r.post_count),
});

/** postCount counts only posts people can see: published, by an active author. */
const countJoin = Prisma.sql`
  LEFT JOIN taggings g ON g.tag_id = t.id AND g.target_type = 'post'
  LEFT JOIN posts p ON p.id = g.target_id AND p.status = 'published'
  LEFT JOIN users u ON u.id = p.author_id AND u.status = 'active'`;

@Injectable()
export class TagsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Tags starting with `q`, most used first. Without `q`: the most used tags. */
  async search(q: string | undefined): Promise<TagView[]> {
    const prefix = (q ?? '').trim().replace(/^#/, '').toLowerCase();
    // LIKE wildcards in the input are matched literally.
    const pattern = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await this.prisma.$queryRaw<TagCountRow[]>`
      SELECT t.id, t.name::text AS name, count(u.id) AS post_count
      FROM tags t ${countJoin}
      WHERE t.name::text LIKE ${pattern}
      GROUP BY t.id
      ORDER BY post_count DESC, t.name ASC
      LIMIT 10`;
    return rows.map(toView);
  }

  async get(name: string): Promise<TagView> {
    const rows = await this.prisma.$queryRaw<TagCountRow[]>`
      SELECT t.id, t.name::text AS name, count(u.id) AS post_count
      FROM tags t ${countJoin}
      WHERE t.name = ${name.toLowerCase()}::citext
      GROUP BY t.id`;
    const row = rows[0];
    if (!row) throw new AppException(HttpStatus.NOT_FOUND, 'TAG_NOT_FOUND');
    return toView(row);
  }
}
