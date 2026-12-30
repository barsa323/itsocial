'use client';

import type { CurrentUser } from '@itp/types';
import { Button, Card, CardContent, CardHeader, CardTitle } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FormMessage } from '@/components/form-message';
import { useSession } from '@/components/session-provider';
import { useErrorMessage } from '@/components/use-error-message';
import { apiFetch, ApiRequestError } from '@/lib/api-client';

const MISSING_KEYS = ['emailVerified', 'displayName', 'bio', 'skills'] as const;

export function DeveloperCard({ user }: { user: CurrentUser }) {
  const t = useTranslations('settings');
  const toMessage = useErrorMessage();
  const { setUser } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDeveloper = user.roles.includes('developer');

  async function become() {
    setBusy(true);
    setError(null);
    try {
      setUser(await apiFetch<CurrentUser>('/me/developer', { method: 'POST', body: {} }));
    } catch (err) {
      const missing =
        err instanceof ApiRequestError ? (err.details?.missing as string[] | undefined) : undefined;
      const known = missing?.filter((m): m is (typeof MISSING_KEYS)[number] =>
        (MISSING_KEYS as readonly string[]).includes(m),
      );
      setError(
        known && known.length > 0
          ? `${t('developerMissingIntro')} ${known.map((m) => t(`missing.${m}`)).join(', ')}`
          : toMessage(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('developerTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-3">
        {isDeveloper ? (
          <FormMessage kind="success">{t('developerAlready')}</FormMessage>
        ) : (
          <>
            <p>{t('developerHint')}</p>
            {error ? <FormMessage kind="error">{error}</FormMessage> : null}
            <Button onClick={() => void become()} disabled={busy}>
              {t('developerSubmit')}
            </Button>
          </>
        )}
        <p className="text-xs text-muted">{t('verifiedDeveloperHint')}</p>
      </CardContent>
    </Card>
  );
}
