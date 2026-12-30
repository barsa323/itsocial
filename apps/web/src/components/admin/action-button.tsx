'use client';

import {
  MODERATION_REASON_MAX,
  MODERATION_REASON_MIN,
  type ModerationAction,
  type ModerationTargetType,
} from '@itp/types';
import { Button, Field, Textarea } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from '../form-message';
import { useErrorMessage } from '../use-error-message';

/**
 * One moderator action. The first click opens a reason field; the action is sent only with a
 * reason (the API requires one and writes it to the audit log).
 */
export function ActionButton({
  action,
  targetType,
  targetId,
  onDone,
  danger = false,
  warning,
}: {
  action: ModerationAction;
  targetType: ModerationTargetType;
  targetId: string;
  onDone: () => void;
  danger?: boolean;
  warning?: string;
}) {
  const t = useTranslations('admin');
  const toMessage = useErrorMessage();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = t(`actions.${action}`);

  if (!open) {
    return (
      <Button
        size="sm"
        variant={danger ? 'secondary' : 'ghost'}
        className={danger ? 'text-danger' : undefined}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
    );
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/admin/moderation', {
        method: 'POST',
        body: { action, targetType, targetId, reason },
      });
      setOpen(false);
      setReason('');
      onDone();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="flex w-full flex-col gap-2 rounded-md border border-border p-3"
      data-testid={`action-${action}`}
    >
      <p className="text-sm font-medium">{label}</p>
      {warning ? <p className="text-xs text-danger">{warning}</p> : null}
      <Field label={t('reason')} htmlFor={`${id}-reason`} hint={t('reasonHint')}>
        <Textarea
          id={`${id}-reason`}
          value={reason}
          maxLength={MODERATION_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
          aria-describedby={`${id}-reason-hint`}
        />
      </Field>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={busy || reason.trim().length < MODERATION_REASON_MIN}
          onClick={() => void confirm()}
        >
          {t('confirm')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t('cancel')}
        </Button>
      </div>
    </div>
  );
}
