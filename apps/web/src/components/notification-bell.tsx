'use client';

import type { NotificationPage } from '@itp/types';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { useSession } from './session-provider';

/** The notifications page sends this after marking something read, so the bell updates at once. */
export const NOTIFICATIONS_CHANGED = 'itp:notifications-changed';
const POLL_MS = 60_000;

/** Link to /notifications with the unread count. Members only; checked again every minute. */
export function NotificationBell() {
  const t = useTranslations();
  const { user } = useSession();
  const [count, setCount] = useState(0);
  const member = user?.emailVerified === true;

  useEffect(() => {
    if (!member) return;
    let active = true;
    const refresh = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const page = await apiFetch<NotificationPage>('/notifications?limit=1&unread=true');
        if (active) setCount(page.unreadCount);
      } catch {
        // A missed refresh is harmless; the next one tries again.
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onChange = (event: Event) => {
      const next = (event as CustomEvent<number>).detail;
      if (typeof next === 'number') setCount(next);
    };
    window.addEventListener(NOTIFICATIONS_CHANGED, onChange);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(NOTIFICATIONS_CHANGED, onChange);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [member]);

  if (!member) return null;
  const shown = count > 99 ? '99+' : String(count);
  return (
    <Link
      href="/notifications"
      aria-label={t('notifications.bell', { count })}
      data-testid="notification-bell"
      className="relative inline-flex items-center rounded-md p-2 text-sm text-muted hover:text-fg"
    >
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        aria-hidden="true"
      >
        <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z" strokeLinejoin="round" />
        <path d="M10 20a2 2 0 0 0 4 0" strokeLinecap="round" />
      </svg>
      {count > 0 ? (
        <span
          aria-hidden="true"
          className="absolute -right-1 -top-1 rounded-full bg-accent px-1.5 text-xs font-semibold leading-5 text-bg"
        >
          {shown}
        </span>
      ) : null}
    </Link>
  );
}
