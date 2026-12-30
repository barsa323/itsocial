'use client';

import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@itp/types';
import { Button, buttonVariants, Field, Input } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { FormMessage } from '@/components/form-message';
import { useSession } from '@/components/session-provider';
import { useErrorMessage } from '@/components/use-error-message';
import { useUrlToken } from '@/components/use-url-token';
import { apiFetch } from '@/lib/api-client';

export function ResetPasswordForm() {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const token = useUrlToken();
  const { setUser } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('password'));
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/auth/reset-password', { method: 'POST', body: { token, password } });
      // Every session was signed out, this one included.
      setUser(null);
      setDone(true);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (token === undefined) return <p className="text-sm text-muted">{t('common.loading')}</p>;
  if (token === null) return <FormMessage kind="error">{t('auth.verifyMissing')}</FormMessage>;
  if (done) {
    return (
      <>
        <FormMessage kind="success">{t('auth.resetDone')}</FormMessage>
        <Link href="/login" className={buttonVariants({ variant: 'secondary' })}>
          {t('auth.goToLogin')}
        </Link>
      </>
    );
  }
  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
      <Field label={t('form.newPassword')} htmlFor="password" hint={t('form.passwordHint')}>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          aria-describedby="password-hint"
        />
      </Field>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      <Button type="submit" disabled={busy}>
        {busy ? t('form.submitting') : t('auth.resetSubmit')}
      </Button>
    </form>
  );
}
