'use client';

import type { NotificationPage, NotificationView } from '@itp/types';
import { Button, cn } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from './form-message';
import { NOTIFICATIONS_CHANGED } from './notification-bell';
import { RequireSession } from './require-session';
import { RelativeTime } from './time';
import { useErrorMessage } from './use-error-message';

function announce(unreadCount: number) {
  window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED, { detail: unreadCount }));
}

/** The sentence for one notification. Every value comes from the API as plain text. */
function useNotificationText() {
  const t = useTranslations('notifications');
  return (n: NotificationView): string => {
    const d = n.data;
    const key =
      n.kind === 'report_resolved' && d.outcome === 'dismissed' ? 'report_dismissed' : n.kind;
    return t(`kinds.${key}`, {
      actor: n.actor?.displayName ?? t('someone'),
      title: d.title ?? '',
      app: d.app ?? '',
      version: d.version ?? '',
      contentType: d.contentType ? t(`contentTypes.${d.contentType}`) : '',
      titlePart: d.title ? t('titlePart', { title: d.title }) : '',
    });
  };
}

function Inbox() {
  const t = useTranslations('notifications');
  const toMessage = useErrorMessage();
  const text = useNotificationText();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [items, setItems] = useState<NotificationView[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (after: string | null) => {
      setBusy(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (unreadOnly) params.set('unread', 'true');
        if (after) params.set('cursor', after);
        const query = params.toString();
        const page = await apiFetch<NotificationPage>(`/notifications${query ? `?${query}` : ''}`);
        setItems((current) => (after && current ? [...current, ...page.items] : page.items));
        setCursor(page.nextCursor);
        setUnread(page.unreadCount);
        announce(page.unreadCount);
      } catch (err) {
        setError(toMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [unreadOnly, toMessage],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  async function markRead(body: { ids: string[] } | { all: true }) {
    setError(null);
    try {
      const res = await apiFetch<{ unreadCount: number }>('/notifications', {
        method: 'PATCH',
        body,
      });
      const ids = 'ids' in body ? new Set(body.ids) : null;
      setItems(
        (current) =>
          current?.map((n) => (!ids || ids.has(n.id) ? { ...n, read: true } : n)) ?? null,
      );
      setUnread(res.unreadCount);
      announce(res.unreadCount);
    } catch (err) {
      setError(toMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label={t('title')} className="flex gap-1">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              role="tab"
              aria-selected={unreadOnly === value}
              onClick={() => setUnreadOnly(value)}
              className={cn(
                'border-b-2 px-3 py-2 text-sm',
                unreadOnly === value
                  ? 'border-accent text-fg'
                  : 'border-transparent text-muted hover:text-fg',
              )}
            >
              {value ? t('tabUnread') : t('tabAll')}
            </button>
          ))}
        </div>
        <Button
          size="sm"
          variant="secondary"
          disabled={unread === 0}
          onClick={() => void markRead({ all: true })}
        >
          {t('markAll')}
        </Button>
      </div>

      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      {items === null ? null : items.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">
          {unreadOnly ? t('emptyUnread') : t('empty')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {items.map((n) => (
            <li
              key={n.id}
              data-testid="notification"
              className={cn('flex flex-col gap-1 px-4 py-3', !n.read && 'bg-card')}
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm">
                  {!n.read ? <span className="sr-only">{t('unread')}: </span> : null}
                  {n.href ? (
                    <Link
                      href={n.href}
                      onClick={() => {
                        if (!n.read) void markRead({ ids: [n.id] });
                      }}
                      className="hover:underline"
                    >
                      {text(n)}
                    </Link>
                  ) : (
                    text(n)
                  )}
                </p>
                {!n.read ? (
                  <button
                    type="button"
                    onClick={() => void markRead({ ids: [n.id] })}
                    className="shrink-0 text-xs text-muted hover:text-fg"
                  >
                    {t('markRead')}
                  </button>
                ) : null}
              </div>
              {n.data.reason ? (
                <p className="text-xs text-muted">{t('reason', { reason: n.data.reason })}</p>
              ) : null}
              <RelativeTime value={n.createdAt} className="text-xs text-muted" />
            </li>
          ))}
        </ul>
      )}
      {cursor ? (
        <Button
          variant="secondary"
          onClick={() => void load(cursor)}
          disabled={busy}
          className="self-center"
        >
          {t('loadMore')}
        </Button>
      ) : null}
    </div>
  );
}

export function NotificationsList() {
  return <RequireSession>{() => <Inbox />}</RequireSession>;
}
