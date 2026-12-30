'use client';

import type { LoginResponse } from '@itp/types';
import { Button, Field, Input } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from './form-message';
import { useErrorMessage } from './use-error-message';

/** The second sign-in step, after a password or Google: the one-time code. */
export function TwoFactorForm({
  challengeToken,
  onDone,
}: {
  challengeToken: string;
  onDone: (result: LoginResponse) => void;
}) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code')).trim();
    setBusy(true);
    setError(null);
    try {
      onDone(
        await apiFetch<LoginResponse>('/auth/2fa/login', {
          method: 'POST',
          body: { challengeToken, code },
        }),
      );
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
      <h2 className="text-base font-medium">{t('auth.twoFactorTitle')}</h2>
      <p className="text-sm text-muted">{t('auth.twoFactorPrompt')}</p>
      <Field label={t('auth.twoFactorCode')} htmlFor="code">
        <Input
          id="code"
          name="code"
          autoComplete="one-time-code"
          inputMode="text"
          required
          autoFocus
        />
      </Field>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      <Button type="submit" disabled={busy}>
        {busy ? t('form.submitting') : t('auth.twoFactorSubmit')}
      </Button>
    </form>
  );
}
