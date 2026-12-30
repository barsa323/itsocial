'use client';

import {
  REPORT_DETAILS_MAX,
  REPORT_REASONS,
  type ReportReason,
  type ReportTargetType,
} from '@itp/types';
import { Button, Field, Select, Textarea } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from './form-message';
import { useSession } from './session-provider';
import { useErrorMessage } from './use-error-message';

/**
 * "Report" for posts, answers, comments, apps and people. Shown to members for things that are
 * not their own; the API checks the same again. A report only reaches the moderators: it
 * changes nothing by itself.
 */
export function ReportButton({
  targetType,
  targetId,
  ownerId,
}: {
  targetType: ReportTargetType;
  targetId: string;
  ownerId: string;
}) {
  const t = useTranslations('report');
  const toMessage = useErrorMessage();
  const { user } = useSession();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>('spam');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  if (!user?.emailVerified || user.id === ownerId) return null;
  if (sent) {
    return (
      <span role="status" className="text-xs text-muted">
        {t('sent')}
      </span>
    );
  }
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs text-muted hover:text-danger hover:underline"
      >
        {t('button')}
      </button>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/reports', {
        method: 'POST',
        body: { targetType, targetId, reason, ...(details.trim() ? { details } : {}) },
      });
      setSent(true);
    } catch (err) {
      setError(toMessage(err));
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-label={t('title')}
      className="flex w-full flex-col gap-3 rounded-md border border-border p-3"
    >
      <p className="text-sm font-medium">
        {t('title')} · {t(`targetTypes.${targetType}`)}
      </p>
      <Field label={t('reason')} htmlFor={`${id}-reason`}>
        <Select
          id={`${id}-reason`}
          value={reason}
          onChange={(e) => setReason(e.target.value as ReportReason)}
        >
          {REPORT_REASONS.map((r) => (
            <option key={r} value={r}>
              {t(`reasons.${r}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('details')} htmlFor={`${id}-details`} hint={t('detailsHint')}>
        <Textarea
          id={`${id}-details`}
          value={details}
          maxLength={REPORT_DETAILS_MAX}
          onChange={(e) => setDetails(e.target.value)}
          aria-describedby={`${id}-details-hint`}
        />
      </Field>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {t('submit')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}
