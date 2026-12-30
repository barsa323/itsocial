'use client';

import type { AppSummary, Page } from '@itp/types';
import { Button } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from '../form-message';
import { useErrorMessage } from '../use-error-message';
import { AppCard } from './app-card';

/** First page from the server; "load more" follows the cursor. `path` keeps the filters. */
export function AppList({
  initial,
  path,
  empty,
}: {
  initial: Page<AppSummary>;
  path: string;
  empty: string;
}) {
  const t = useTranslations('apps');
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
      const page = await apiFetch<Page<AppSummary>>(
        `${path}${joiner}cursor=${encodeURIComponent(cursor)}`,
      );
      setItems((current) => {
        const seen = new Set(current.map((a) => a.id));
        return [...current, ...page.items.filter((a) => !seen.has(a.id))];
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
      {items.map((app) => (
        <AppCard key={app.id} app={app} />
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
