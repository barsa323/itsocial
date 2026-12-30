'use client';

import { buttonVariants } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { FormMessage } from '@/components/form-message';
import { useSession } from '@/components/session-provider';
import { useErrorMessage } from '@/components/use-error-message';
import { useUrlToken } from '@/components/use-url-token';
import { apiFetch } from '@/lib/api-client';

export function VerifyEmail() {
  const t = useTranslations('auth');
  const nav = useTranslations('nav');
  const toMessage = useErrorMessage();
  const token = useUrlToken();
  const { user, reload } = useSession();
  const sent = useRef(false);
  const [state, setState] = useState<
    { kind: 'pending' } | { kind: 'done' } | { kind: 'error'; message: string }
  >({
    kind: 'pending',
  });

  useEffect(() => {
    if (token === undefined || sent.current) return;
    sent.current = true;
    if (token === null) {
      setState({ kind: 'error', message: t('verifyMissing') });
      return;
    }
    apiFetch('/auth/verify-email', { method: 'POST', body: { token } })
      .then(async () => {
        setState({ kind: 'done' });
        if (user) await reload();
      })
      .catch((error: unknown) => setState({ kind: 'error', message: toMessage(error) }));
  }, [token, t, toMessage, user, reload]);

  if (state.kind === 'pending')
    return (
      <p role="status" className="text-sm text-muted">
        {t('verifying')}
      </p>
    );
  return (
    <>
      <FormMessage kind={state.kind === 'done' ? 'success' : 'error'}>
        {state.kind === 'done' ? t('verifyDone') : state.message}
      </FormMessage>
      <Link
        href={user ? '/settings' : '/login'}
        className={buttonVariants({ variant: 'secondary' })}
      >
        {user ? nav('settings') : t('goToLogin')}
      </Link>
    </>
  );
}
