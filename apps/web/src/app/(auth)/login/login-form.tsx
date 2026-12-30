'use client';

import { ACCOUNT_ERROR_CODES, type LoginResponse } from '@itp/types';
import { Button, Field, Input } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { FormMessage } from '@/components/form-message';
import { TwoFactorForm } from '@/components/two-factor-form';
import { useErrorMessage } from '@/components/use-error-message';
import { useFinishLogin } from '@/components/use-finish-login';
import { ApiRequestError, apiFetch } from '@/lib/api-client';

/** Codes the API may send back in ?error= when Google sign-in did not work. */
const REDIRECT_ERRORS: ReadonlySet<string> = new Set([
  ...ACCOUNT_ERROR_CODES.filter((code) => code.startsWith('GOOGLE_')),
  'ACCOUNT_SUSPENDED',
  'RATE_LIMITED',
]);

/** Email and password, then (only when 2FA is on) the one-time code. */
export function LoginForm() {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const finish = useFinishLogin();
  const redirectError = useSearchParams().get('error');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() =>
    redirectError && REDIRECT_ERRORS.has(redirectError)
      ? toMessage(new ApiRequestError(400, redirectError))
      : null,
  );
  const [challenge, setChallenge] = useState<string | null>(null);

  async function onLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const result = await apiFetch<LoginResponse>('/auth/login', {
        method: 'POST',
        body: { email: String(data.get('email')), password: String(data.get('password')) },
      });
      if (result.status === 'two_factor_required') setChallenge(result.challengeToken);
      else finish(result);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (challenge) return <TwoFactorForm challengeToken={challenge} onDone={finish} />;

  return (
    <form onSubmit={(e) => void onLogin(e)} className="flex flex-col gap-4">
      <Field label={t('form.email')} htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label={t('form.password')} htmlFor="password">
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </Field>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      <Button type="submit" disabled={busy}>
        {busy ? t('form.submitting') : t('auth.loginSubmit')}
      </Button>
      <Link href="/forgot-password" className="text-center text-sm text-accent hover:underline">
        {t('auth.forgotLink')}
      </Link>
    </form>
  );
}
