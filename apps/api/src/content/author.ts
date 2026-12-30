import type { AuthorSummary } from '@itp/types';

/** Prisma select for the author shown next to any piece of content. */
export const authorSelect = {
  id: true,
  username: true,
  profile: { select: { displayName: true } },
  roles: { where: { role: 'verified_developer' as const }, select: { role: true } },
} as const;

export interface AuthorRow {
  id: string;
  username: string;
  profile: { displayName: string } | null;
  roles: { role: string }[];
}

export function toAuthor(row: AuthorRow): AuthorSummary {
  return {
    id: row.id,
    username: row.username,
    displayName: row.profile?.displayName ?? row.username,
    verifiedDeveloper: row.roles.length > 0,
  };
}

/** Content is visible only while its author's account is active. */
export const activeAuthor = { author: { status: 'active' as const } };
