'use client';

import {
  type AppVersionView,
  MODERATION_REASON_MAX,
  MODERATION_REASON_MIN,
  type Page,
  type ReportCloseStatus,
  type ReportGroup,
  type ReportListStatus,
  type ReportTargetSummary,
} from '@itp/types';
import { Badge, Button, Card, CardContent, CardHeader, cn, Field, Textarea } from '@itp/ui';
import { formatDateTime } from '@itp/i18n';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { useScanResultText } from '../apps/status-badge';
import { FormMessage } from '../form-message';
import { useErrorMessage } from '../use-error-message';
import { ActionButton } from './action-button';
import { AdminGate } from './admin-gate';

/** "infected:Win.Test" → words a moderator reads. */
function useRescanText() {
  const t = useTranslations('admin.rescanResults');
  const scanText = useScanResultText();
  return (result: string): string => {
    const [kind, ...rest] = result.split(':');
    const detail = rest.join(':');
    switch (kind) {
      case 'pending':
      case 'clean':
      case 'file_changed':
        return t(kind);
      case 'infected':
        return t('infected', { detail });
      case 'invalid':
      case 'failed':
        return t(kind, { detail: scanText(detail) });
      default:
        return result;
    }
  };
}

function VersionRows({ versions, onDone }: { versions: AppVersionView[]; onDone: () => void }) {
  const t = useTranslations();
  const rescanText = useRescanText();
  return (
    <section aria-label={t('admin.reports.versions')} className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">{t('admin.reports.versions')}</h3>
      {versions.map((v) => {
        const suspended = v.files.some((f) => f.downloadsSuspended);
        const live = v.status === 'published';
        return (
          <div key={v.id} className="flex flex-col gap-2 rounded-md border border-border p-3">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{v.version}</span>
              <Badge>{t(`versionStatus.${v.status}`)}</Badge>
              {suspended ? (
                <Badge className="border-danger text-danger">{t('admin.reports.suspended')}</Badge>
              ) : null}
            </p>
            <ul className="flex flex-col gap-1 text-xs text-muted">
              {v.files.map((f) => (
                <li key={f.id}>
                  {t(`platforms.${f.platform}`)} · <span className="break-all">{f.fileName}</span>
                  {f.externalUrl ? (
                    <span className="ml-2 break-all">
                      {t('badges.notScanned')}: {f.externalUrl}
                    </span>
                  ) : null}
                  {f.rescanResult ? (
                    <span
                      data-testid="rescan-result"
                      className={cn(
                        'ml-2',
                        f.rescanResult === 'clean' ? 'text-accent' : 'text-fg',
                        /^(infected|file_changed|invalid)/.test(f.rescanResult) && 'text-danger',
                      )}
                    >
                      {t('admin.reports.rescan', { result: rescanText(f.rescanResult) })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {live ? (
              <div className="flex flex-wrap gap-2">
                <ActionButton
                  action={suspended ? 'resume_downloads' : 'suspend_downloads'}
                  targetType="app_version"
                  targetId={v.id}
                  onDone={onDone}
                />
                {v.files.some((f) => f.githubRepository === null) ? (
                  <ActionButton
                    action="rescan"
                    targetType="app_version"
                    targetId={v.id}
                    onDone={onDone}
                  />
                ) : null}
                <ActionButton
                  action="take_down"
                  targetType="app_version"
                  targetId={v.id}
                  onDone={onDone}
                  danger
                  warning={t('admin.takeDownWarning')}
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

function TargetActions({ target, onDone }: { target: ReportTargetSummary; onDone: () => void }) {
  if (!target.exists) return null;
  const common = { targetId: target.id, onDone };
  if (target.type === 'app') {
    return target.status === 'removed' ? (
      <ActionButton action="restore_app" targetType="app" {...common} />
    ) : (
      <ActionButton action="remove_app" targetType="app" danger {...common} />
    );
  }
  if (target.type === 'user') {
    if (target.ownerIsStaff) return null;
    return target.status === 'suspended' ? (
      <ActionButton action="unsuspend_user" targetType="user" {...common} />
    ) : (
      <ActionButton action="suspend_user" targetType="user" danger {...common} />
    );
  }
  if (target.status === 'published') {
    return <ActionButton action="hide" targetType={target.type} danger {...common} />;
  }
  if (target.status === 'removed') {
    return <ActionButton action="restore" targetType={target.type} {...common} />;
  }
  return null;
}

function CloseForm({ reportId, onDone }: { reportId: string; onDone: () => void }) {
  const t = useTranslations('admin.reports');
  const toMessage = useErrorMessage();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function close(status: ReportCloseStatus) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/admin/reports/${reportId}`, {
        method: 'PATCH',
        body: { status, reason: note },
      });
      onDone();
    } catch (err) {
      setError(toMessage(err));
      setBusy(false);
    }
  }

  const ready = !busy && note.trim().length >= MODERATION_REASON_MIN;
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <Field label={t('note')} htmlFor={`note-${reportId}`} hint={t('noteHint')}>
        <Textarea
          id={`note-${reportId}`}
          value={note}
          maxLength={MODERATION_REASON_MAX}
          onChange={(e) => setNote(e.target.value)}
          aria-describedby={`note-${reportId}-hint`}
        />
      </Field>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!ready} onClick={() => void close('resolved')}>
          {t('resolve')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!ready}
          onClick={() => void close('dismissed')}
        >
          {t('dismiss')}
        </Button>
      </div>
    </div>
  );
}

function GroupCard({
  group,
  open,
  onDone,
}: {
  group: ReportGroup;
  open: boolean;
  onDone: () => void;
}) {
  const t = useTranslations();
  const { target, reports } = group;
  const date = formatDateTime;

  return (
    <Card data-testid="report-group">
      <CardHeader className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{t(`report.targetTypes.${target.type}`)}</Badge>
          <Badge>{t(`admin.targetStatus.${target.status}`)}</Badge>
          {open ? (
            <span className="text-xs text-muted">
              {t('admin.reports.count', { count: reports.length })}
            </span>
          ) : null}
        </div>
        {target.exists ? (
          <h2 className="text-lg font-semibold">
            {target.href ? (
              <Link href={target.href} className="hover:underline">
                {target.title || target.excerpt.slice(0, 80)}
              </Link>
            ) : (
              target.title || target.excerpt.slice(0, 80)
            )}
          </h2>
        ) : (
          <p className="text-sm text-muted">{t('admin.reports.missing')}</p>
        )}
        {target.owner ? (
          <p className="text-sm text-muted">
            {t('admin.reports.owner')}:{' '}
            <Link href={`/u/${target.owner.username}`} className="text-fg hover:underline">
              @{target.owner.username}
            </Link>
            {target.ownerIsStaff ? (
              <Badge className="ml-2">{t('admin.reports.staff')}</Badge>
            ) : null}
          </p>
        ) : null}
        {target.excerpt && target.type !== 'post' ? (
          <p className="whitespace-pre-line text-sm text-fg/90">{target.excerpt}</p>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex flex-col gap-2">
          {reports.map((r) => (
            <li key={r.id} className="flex flex-col gap-0.5 text-sm" data-testid="report">
              <p>
                <span className="font-medium">{t(`report.reasons.${r.reason}`)}</span>
                <span className="text-muted">
                  {' '}
                  · @{r.reporter.username} · {date(r.createdAt)}
                </span>
              </p>
              {r.details ? <p className="whitespace-pre-line text-fg/90">{r.details}</p> : null}
              {r.status !== 'open' && r.resolvedBy && r.resolvedAt ? (
                <p className="text-xs text-muted">
                  {t('admin.reports.resolvedBy', {
                    status: t(`admin.reports.statuses.${r.status}`),
                    username: r.resolvedBy.username,
                    date: date(r.resolvedAt),
                  })}
                  {r.resolution ? ` — ${r.resolution}` : ''}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
        {target.versions && target.versions.length > 0 ? (
          <VersionRows versions={target.versions} onDone={onDone} />
        ) : null}
        <div className="flex flex-wrap gap-2">
          <TargetActions target={target} onDone={onDone} />
        </div>
        {open && reports[0] ? <CloseForm reportId={reports[0].id} onDone={onDone} /> : null}
      </CardContent>
    </Card>
  );
}

function Reports() {
  const t = useTranslations('admin');
  const toMessage = useErrorMessage();
  const [status, setStatus] = useState<ReportListStatus>('open');
  const [groups, setGroups] = useState<ReportGroup[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(
    async (after: string | null) => {
      setError(null);
      try {
        const page = await apiFetch<Page<ReportGroup>>(
          `/admin/reports?status=${status}${after ? `&cursor=${encodeURIComponent(after)}` : ''}`,
        );
        setGroups((current) => (after && current ? [...current, ...page.items] : page.items));
        setCursor(page.nextCursor);
      } catch (err) {
        setError(toMessage(err));
      }
    },
    [status, toMessage],
  );

  useEffect(() => {
    setGroups(null);
    void load(null);
  }, [load]);

  const done = () => {
    setNotice(t('done'));
    void load(null);
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label={t('tabs.reports')} className="flex gap-1">
        {(['open', 'closed'] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={status === value}
            onClick={() => {
              setNotice(null);
              setStatus(value);
            }}
            className={cn(
              'border-b-2 px-3 py-2 text-sm',
              status === value
                ? 'border-accent text-fg'
                : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {t(`reports.${value}`)}
          </button>
        ))}
      </div>
      {notice ? <FormMessage kind="success">{notice}</FormMessage> : null}
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      {groups?.length === 0 ? (
        <p className="text-sm text-muted">
          {status === 'open' ? t('reports.empty') : t('reports.emptyClosed')}
        </p>
      ) : null}
      {groups?.map((group) => (
        <GroupCard
          key={`${group.target.type}:${group.target.id}:${group.reports[0]?.id ?? ''}`}
          group={group}
          open={status === 'open'}
          onDone={done}
        />
      ))}
      {cursor ? (
        <Button variant="secondary" className="self-center" onClick={() => void load(cursor)}>
          {t('loadMore')}
        </Button>
      ) : null}
    </div>
  );
}

/** /admin/reports: what members reported, grouped by thing, with every moderator action. */
export function ReportsPanel() {
  return <AdminGate>{() => <Reports />}</AdminGate>;
}
