'use client';

import { type DownloadLink, REJECT_REASON_MAX, type ReviewQueueItem } from '@itp/types';
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  Field,
  Textarea,
} from '@itp/ui';
import { formatDateTime } from '@itp/i18n';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { formatBytes } from '@/lib/bytes';
import { FormMessage } from '../form-message';
import { AdminGate } from '../admin/admin-gate';
import { useErrorMessage } from '../use-error-message';

function ReviewItem({
  item,
  onDone,
}: {
  item: ReviewQueueItem;
  onDone: (message: string) => void;
}) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { app, version } = item;

  async function decide(decision: 'approve' | 'reject') {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/admin/versions/${version.id}/decision`, {
        method: 'POST',
        body: decision === 'reject' ? { decision, reason } : { decision },
      });
      onDone(decision === 'approve' ? t('review.approved') : t('review.rejected'));
    } catch (err) {
      setError(toMessage(err));
      setBusy(false);
    }
  }

  async function download(fileId: string) {
    setError(null);
    try {
      const link = await apiFetch<DownloadLink>(`/admin/files/${fileId}/download-url`, {
        method: 'POST',
      });
      window.location.assign(link.url);
    } catch (err) {
      setError(toMessage(err));
    }
  }

  return (
    <Card data-testid="review-item">
      <CardHeader className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">
            <Link href={`/apps/${app.slug}`} className="hover:underline">
              {app.name}
            </Link>{' '}
            <span className="font-normal text-muted">{version.version}</span>
          </h2>
          {item.isFirstVersion ? <Badge>{t('review.firstVersion')}</Badge> : null}
          <Badge>{t(`appCategories.${app.category}`)}</Badge>
        </div>
        <p className="text-sm text-fg/90">{app.summary}</p>
        <p className="flex flex-wrap gap-x-3 text-sm text-muted">
          <span>
            {t('review.owner')}:{' '}
            <Link href={`/u/${app.owner.username}`} className="text-fg hover:underline">
              @{app.owner.username}
            </Link>
            {app.owner.verifiedDeveloper ? (
              <span className="ml-1 text-accent">✓ {t('badges.verifiedDeveloper')}</span>
            ) : null}
          </span>
          {app.githubUrl ? (
            <a
              href={app.githubUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="hover:underline"
            >
              GitHub
            </a>
          ) : (
            <span>{t('review.noGithub')}</span>
          )}
          {version.submittedAt ? (
            <span>
              {t('review.submittedAt', {
                date: formatDateTime(version.submittedAt),
              })}
            </span>
          ) : null}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {version.changelog.trim() ? (
          <p className="whitespace-pre-wrap text-sm">{version.changelog}</p>
        ) : null}
        <ul className="flex flex-col divide-y divide-border">
          {version.files.map((file) => (
            <li key={file.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
              <div className="min-w-0 text-sm">
                <p>
                  {t(`platforms.${file.platform}`)} ·{' '}
                  <span className="break-all">{file.fileName}</span>{' '}
                  {file.size !== null ? (
                    <span className="text-xs text-muted">{formatBytes(file.size)}</span>
                  ) : null}
                </p>
                {file.externalUrl ? (
                  <>
                    <p className="break-all text-xs text-muted">{file.externalUrl}</p>
                    <p className="text-xs text-danger">{t('review.githubUnscanned')}</p>
                  </>
                ) : null}
                {file.sha256 ? (
                  <p className="text-xs text-muted">
                    {t('apps.sha256')}: <code className="break-all font-mono">{file.sha256}</code>
                  </p>
                ) : null}
              </div>
              {file.externalUrl ? (
                <a
                  href={file.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                >
                  {t('review.openGithub')}
                </a>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => void download(file.id)}>
                  {t('review.downloadForReview')}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <Field
          label={t('review.rejectReason')}
          htmlFor={`reason-${version.id}`}
          hint={t('review.rejectReasonHint')}
        >
          <Textarea
            id={`reason-${version.id}`}
            value={reason}
            maxLength={REJECT_REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
            aria-describedby={`reason-${version.id}-hint`}
          />
        </Field>
        {error ? <FormMessage kind="error">{error}</FormMessage> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void decide('approve')}>
            {t('review.approve')}
          </Button>
          <Button
            variant="secondary"
            disabled={busy || reason.trim().length < 3}
            onClick={() => void decide('reject')}
          >
            {t('review.reject')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Queue() {
  const t = useTranslations('review');
  const tCommon = useTranslations('common');
  const toMessage = useErrorMessage();
  const [items, setItems] = useState<ReviewQueueItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await apiFetch<ReviewQueueItem[]>('/admin/review-queue'));
    } catch (err) {
      setError(toMessage(err));
    }
  }, [toMessage]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <FormMessage kind="error">{error}</FormMessage>;
  if (!items) return <p className="text-sm text-muted">{tCommon('loading')}</p>;
  return (
    <div className="flex flex-col gap-4">
      {notice ? <FormMessage kind="success">{notice}</FormMessage> : null}
      {items.length === 0 ? <p className="text-sm text-muted">{t('empty')}</p> : null}
      {items.map((item) => (
        <ReviewItem
          key={item.version.id}
          item={item}
          onDone={(message) => {
            setNotice(message);
            setItems((current) => current?.filter((i) => i.version.id !== item.version.id) ?? null);
          }}
        />
      ))}
    </div>
  );
}

/**
 * /admin/review. The page only helps: the API checks the moderator role and the two-factor
 * session on every request.
 */
export function ReviewQueue() {
  return <AdminGate>{() => <Queue />}</AdminGate>;
}
