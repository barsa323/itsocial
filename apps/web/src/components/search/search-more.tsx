'use client';

import type { SearchResults } from '@itp/types';
import { Button } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { AppCard } from '../apps/app-card';
import { FormMessage } from '../form-message';
import { PostCard } from '../post-card';
import { useErrorMessage } from '../use-error-message';
import { UserResult } from './search-items';

type PagedType = 'posts' | 'questions' | 'apps' | 'users';

/** A result can move between pages when data changes; keep its first copy. */
function unique<T extends { id: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

/** One kind of result with "load more". The first page comes from the server. */
export function SearchMore({
  type,
  initial,
  path,
  empty,
}: {
  type: PagedType;
  initial: SearchResults;
  /** API path with q and type, e.g. "/search?q=docker&type=posts". */
  path: string;
  empty: string;
}) {
  const t = useTranslations('search');
  const toMessage = useErrorMessage();
  const [pages, setPages] = useState<SearchResults[]>([initial]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cursor = pages.at(-1)?.nextCursor ?? null;

  async function more() {
    if (!cursor) return;
    setBusy(true);
    setError(null);
    try {
      const page = await apiFetch<SearchResults>(`${path}&cursor=${encodeURIComponent(cursor)}`);
      setPages((current) => [...current, page]);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const posts =
    type === 'posts' || type === 'questions' ? unique(pages.flatMap((p) => p[type])) : [];
  const apps = type === 'apps' ? unique(pages.flatMap((p) => p.apps)) : [];
  const users = type === 'users' ? unique(pages.flatMap((p) => p.users)) : [];
  if (posts.length + apps.length + users.length === 0) {
    return <p className="py-8 text-center text-sm text-muted">{empty}</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      {posts.map((post) => (
        <PostCard key={post.id} post={post} />
      ))}
      {apps.map((app) => (
        <AppCard key={app.id} app={app} />
      ))}
      {users.map((user) => (
        <UserResult key={user.id} user={user} />
      ))}
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      {cursor ? (
        <Button
          variant="secondary"
          onClick={() => void more()}
          disabled={busy}
          className="self-center"
        >
          {t('loadMore')}
        </Button>
      ) : null}
    </div>
  );
}
