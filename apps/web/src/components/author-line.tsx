import type { AuthorSummary } from '@itp/types';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { RelativeTime } from './time';

/** "Name · @username · 5 минутын өмнө (edited)". Works in server and client components. */
export function AuthorLine({
  author,
  createdAt,
  editedAt,
}: {
  author: AuthorSummary;
  createdAt: string;
  editedAt?: string | null;
}) {
  const t = useTranslations();
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
      <Link href={`/u/${author.username}`} className="font-medium text-fg hover:underline">
        {author.displayName}
      </Link>
      {author.verifiedDeveloper ? (
        <span className="text-xs text-accent" title={t('badges.verifiedDeveloper')}>
          ✓ {t('badges.verifiedDeveloper')}
        </span>
      ) : null}
      <span>@{author.username}</span>
      <span aria-hidden="true">·</span>
      <RelativeTime value={createdAt} />
      {editedAt ? <span>({t('post.edited')})</span> : null}
    </p>
  );
}
