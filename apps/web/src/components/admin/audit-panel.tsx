'use client';

import type { AuditLogView, Page } from '@itp/types';
import { Button, Input } from '@itp/ui';
import { formatDateTime } from '@itp/i18n';
import { useTranslations } from 'next-intl';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from '../form-message';
import { useErrorMessage } from '../use-error-message';
import { AdminGate } from './admin-gate';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function useActionLabel() {
  const t = useTranslations('admin');
  return (action: string): string => {
    const moderation = action.startsWith('moderation.') ? action.slice('moderation.'.length) : null;
    if (moderation && t.has(`actions.${moderation}`)) return t(`actions.${moderation}`);
    const key = action.replace(/\./g, '_');
    if (t.has(`audit.labels.${key}`)) return t(`audit.labels.${key}`);
    return action;
  };
}

function AuditLog() {
  const t = useTranslations('admin');
  const toMessage = useErrorMessage();
  const label = useActionLabel();
  const [filter, setFilter] = useState('');
  const [targetId, setTargetId] = useState('');
  const [items, setItems] = useState<AuditLogView[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (after: string | null) => {
      setError(null);
      try {
        const params = new URLSearchParams();
        if (targetId) params.set('targetId', targetId);
        if (after) params.set('cursor', after);
        const query = params.toString();
        const page = await apiFetch<Page<AuditLogView>>(
          `/admin/audit-logs${query ? `?${query}` : ''}`,
        );
        setItems((current) => (after && current ? [...current, ...page.items] : page.items));
        setCursor(page.nextCursor);
      } catch (err) {
        setError(toMessage(err));
      }
    },
    [targetId, toMessage],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = filter.trim();
    setTargetId(UUID.test(value) ? value : '');
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <label htmlFor="audit-target" className="sr-only">
          {t('audit.filter')}
        </label>
        <Input
          id="audit-target"
          value={filter}
          placeholder={t('audit.filter')}
          onChange={(e) => setFilter(e.target.value)}
          className="max-w-md font-mono"
        />
        <Button type="submit" variant="secondary">
          {t('audit.filter')}
        </Button>
        {targetId ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setFilter('');
              setTargetId('');
            }}
          >
            {t('audit.clear')}
          </Button>
        ) : null}
      </form>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      {items?.length === 0 ? <p className="text-sm text-muted">{t('audit.empty')}</p> : null}
      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
        {items?.map((entry) => (
          <li
            key={entry.id}
            className="flex flex-col gap-1 px-4 py-3 text-sm"
            data-testid="audit-entry"
          >
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{label(entry.action)}</span>
              <span className="text-muted">
                {entry.actor ? `@${entry.actor.username}` : t('audit.system')}
              </span>
              <time dateTime={entry.createdAt} className="text-xs text-muted">
                {formatDateTime(entry.createdAt)}
              </time>
            </p>
            <p className="text-xs text-muted">
              {entry.targetType} ·{' '}
              <button
                type="button"
                className="font-mono hover:text-fg hover:underline"
                onClick={() => {
                  setFilter(entry.targetId);
                  setTargetId(entry.targetId);
                }}
              >
                {entry.targetId}
              </button>
            </p>
            {entry.reason ? <p className="whitespace-pre-line">{entry.reason}</p> : null}
          </li>
        ))}
      </ul>
      {cursor ? (
        <Button variant="secondary" className="self-center" onClick={() => void load(cursor)}>
          {t('loadMore')}
        </Button>
      ) : null}
    </div>
  );
}

/** /admin/audit: the append-only log of moderator and admin actions. Read-only. */
export function AuditPanel() {
  return <AdminGate>{() => <AuditLog />}</AdminGate>;
}
