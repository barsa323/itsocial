'use client';

import type { AdminUserView } from '@itp/types';
import { Badge, Button, Input } from '@itp/ui';
import { formatDate } from '@itp/i18n';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from '../form-message';
import { useErrorMessage } from '../use-error-message';
import { ActionButton } from './action-button';
import { AdminGate } from './admin-gate';

function Users({ selfId }: { selfId: string }) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<AdminUserView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setUsers(
        await apiFetch<AdminUserView[]>(
          `/admin/users${query ? `?q=${encodeURIComponent(query)}` : ''}`,
        ),
      );
    } catch (err) {
      setError(toMessage(err));
    }
  }, [query, toMessage]);

  useEffect(() => {
    void load();
  }, [load]);

  function submit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setQuery(q.trim());
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={submit} role="search" className="flex gap-2">
        <label htmlFor="admin-user-q" className="sr-only">
          {t('admin.users.search')}
        </label>
        <Input
          id="admin-user-q"
          type="search"
          value={q}
          maxLength={80}
          placeholder={t('admin.users.search')}
          onChange={(e) => setQ(e.target.value)}
        />
        <Button type="submit" variant="secondary">
          {t('search.submit')}
        </Button>
      </form>
      {notice ? <FormMessage kind="success">{notice}</FormMessage> : null}
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      {users?.length === 0 ? <p className="text-sm text-muted">{t('admin.users.empty')}</p> : null}
      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
        {users?.map((user) => (
          <li key={user.id} className="flex flex-col gap-2 px-4 py-3" data-testid="admin-user">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Link href={`/u/${user.username}`} className="font-medium hover:underline">
                {user.displayName}
              </Link>
              <span className="text-muted">@{user.username}</span>
              <Badge className={user.status === 'suspended' ? 'border-danger text-danger' : ''}>
                {t(`admin.targetStatus.${user.status}`)}
              </Badge>
              {user.isStaff ? <Badge>{t('admin.users.staff')}</Badge> : null}
              {!user.emailVerified ? <Badge>{t('admin.users.unverified')}</Badge> : null}
              <span className="text-xs text-muted">
                {t('admin.users.joined', {
                  date: formatDate(user.createdAt),
                })}
              </span>
            </div>
            {!user.isStaff && user.id !== selfId ? (
              <div className="flex flex-wrap gap-2">
                <ActionButton
                  action={user.status === 'suspended' ? 'unsuspend_user' : 'suspend_user'}
                  targetType="user"
                  targetId={user.id}
                  danger={user.status !== 'suspended'}
                  onDone={() => {
                    setNotice(t('admin.done'));
                    void load();
                  }}
                />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** /admin/users: find accounts, suspend and reopen them. Emails are not shown. */
export function UsersPanel() {
  return <AdminGate>{(user) => <Users selfId={user.id} />}</AdminGate>;
}
