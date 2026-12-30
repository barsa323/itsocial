'use client';

import type { GooglePending, LoginResponse } from '@itp/types';
import { Button, Field, Input } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useState } from 'react';
import { FormMessage } from '@/components/form-message';
import { TwoFactorForm } from '@/components/two-factor-form';
import { useErrorMessage } from '@/components/use-error-message';
import { useFinishLogin } from '@/components/use-finish-login';
import { apiFetch } from '@/lib/api-client';

/** A new member chooses a username; a member with two-factor on enters the code. */
export function GoogleFinish() {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const finish = useFinishLogin();
  const [pending, setPending] = useState<GooglePending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<GooglePending>('/auth/google/pending')
      .then(setPending)
      .catch((err: unknown) => setError(toMessage(err)));
  }, [toMessage]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const username = String(new FormData(event.currentTarget).get('username')).toLowerCase();
    setBusy(true);
    setError(null);
    try {
      finish(
        await apiFetch<LoginResponse>('/auth/google/complete', {
          method: 'POST',
          body: { username },
        }),
      );
    } catch (err) {
      setError(toMessage(err));
      setBusy(false);
    }
  }

  if (!pending) {
    return error ? (
      <FormMessage kind="error">{error}</FormMessage>
    ) : (
      <p className="text-sm text-muted">{t('auth.googleChecking')}</p>
    );
  }
  if (pending.status === 'two_factor_required') {
    return <TwoFactorForm challengeToken={pending.challengeToken} onDone={finish} />;
  }
  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
      <p className="break-words text-sm text-muted">
        {t('auth.googleUsernameIntro', { email: pending.email })}
      </p>
      <Field label={t('form.username')} htmlFor="username" hint={t('form.usernameHint')}>
        <Input
          id="username"
          name="username"
          autoComplete="username"
          required
          autoFocus
          pattern="[a-z0-9_]{3,30}"
          aria-describedby="username-hint"
          placeholder={t('auth.usernamePlaceholder')}
          autoCapitalize="none"
        />
      </Field>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      <Button type="submit" disabled={busy}>
        {busy ? t('form.submitting') : t('auth.registerSubmit')}
      </Button>
    </form>
  );
}
