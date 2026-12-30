'use client';

import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@itp/types';
import { Button, Field, Input } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { FormMessage } from '@/components/form-message';
import { useErrorMessage } from '@/components/use-error-message';
import { apiFetch } from '@/lib/api-client';

export function RegisterForm() {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/auth/register', {
        method: 'POST',
        body: {
          email: String(data.get('email')),
          username: String(data.get('username')).toLowerCase(),
          password: String(data.get('password')),
        },
      });
      setDone(true);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) return <FormMessage kind="success">{t('auth.registerDone')}</FormMessage>;

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4" noValidate={false}>
      <Field label={t('form.email')} htmlFor="email">
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          placeholder={t('auth.emailPlaceholder')}
        />
      </Field>
      <Field label={t('form.username')} htmlFor="username" hint={t('form.usernameHint')}>
        <Input
          id="username"
          name="username"
          autoComplete="username"
          required
          pattern="[a-z0-9_]{3,30}"
          aria-describedby="username-hint"
          placeholder={t('auth.usernamePlaceholder')}
          autoCapitalize="none"
        />
      </Field>
      <Field label={t('form.password')} htmlFor="password" hint={t('form.passwordHint')}>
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
        {busy ? t('form.submitting') : t('auth.registerSubmit')}
      </Button>
    </form>
  );
}
