import type { TagView, UserSearchItem } from '@itp/types';
import { Badge, Card } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

/** A person in search results: name, username, badge and skills. No email, ever. */
export function UserResult({ user }: { user: UserSearchItem }) {
  const t = useTranslations();
  return (
    <Card className="flex flex-col gap-1 p-4" data-testid="user-result">
      <p className="flex flex-wrap items-center gap-2">
        <Link href={`/u/${user.username}`} className="font-semibold hover:underline">
          {user.displayName}
        </Link>
        <span className="text-sm text-muted">@{user.username}</span>
        {user.verifiedDeveloper ? (
          <span className="text-xs text-accent">✓ {t('badges.verifiedDeveloper')}</span>
        ) : null}
      </p>
      {user.skills.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {user.skills.slice(0, 6).map((skill) => (
            <Badge key={skill}>{skill}</Badge>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

export function TagResults({ tags }: { tags: TagView[] }) {
  const t = useTranslations('tags');
  return (
    <ul className="flex flex-wrap gap-2">
      {tags.map((tag) => (
        <li key={tag.id}>
          <Link
            href={`/tags/${encodeURIComponent(tag.name)}`}
            className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-sm hover:border-accent"
          >
            #{tag.name}
            <span className="text-xs text-muted">{t('postCount', { count: tag.postCount })}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
