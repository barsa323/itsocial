'use client';

import { Button } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { useSession } from './session-provider';
import { useErrorMessage } from './use-error-message';

/** Reminds a signed-in user with an unverified email, with a button to send the link again. */
export function VerifyBanner() {
  const t = useTranslations('auth');
  const toMessage = useErrorMessage();
  const { user } = useSession();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user || user.emailVerified) return null;

  async function resend() {
    setBusy(true);
    try {
      await apiFetch('/auth/resend-verification', { method: 'POST', body: {} });
      setNote(t('resent'));
    } catch (error) {
      setNote(toMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="status"
      className="mb-4 flex flex-col gap-2 rounded-md border border-accent/50 bg-card p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <span>{note ?? t('notVerifiedBanner')}</span>
      <Button size="sm" variant="secondary" onClick={() => void resend()} disabled={busy}>
        {t('resend')}
      </Button>
    </div>
  );
}
