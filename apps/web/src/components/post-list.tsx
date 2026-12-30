'use client';

import type { Page, PostSummary } from '@itp/types';
import { Button } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from './form-message';
import { PostCard } from './post-card';
import { useErrorMessage } from './use-error-message';

/**
 * The first page comes from the server; "load more" asks the API for the next cursor page.
 * `path` is the API list path with its filters, e.g. "/posts?type=question".
 */
export function PostList({
  initial,
  path,
  empty,
}: {
  initial: Page<PostSummary>;
  path: string;
  empty: string;
}) {
  const t = useTranslations('feed');
  const toMessage = useErrorMessage();
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function more() {
    if (!cursor) return;
    setBusy(true);
    setError(null);
    try {
      const joiner = path.includes('?') ? '&' : '?';
      const page = await apiFetch<Page<PostSummary>>(
        `${path}${joiner}cursor=${encodeURIComponent(cursor)}`,
      );
      // A post could appear twice if one was deleted between pages; keep the first copy.
      setItems((current) => {
        const seen = new Set(current.map((p) => p.id));
        return [...current, ...page.items.filter((p) => !seen.has(p.id))];
      });
      setCursor(page.nextCursor);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (items.length === 0) return <p className="py-8 text-center text-sm text-muted">{empty}</p>;
  return (
    <div className="flex flex-col gap-3">
      {items.map((post) => (
        <PostCard key={post.id} post={post} />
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
