'use client';

import type { CurrentUser, Theme } from '@itp/types';
import { Card, CardContent, CardHeader, CardTitle } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { RequireSession } from '@/components/require-session';
import { ThemeToggle } from '@/components/theme-toggle';
import { DeveloperCard } from './developer-card';
import { ProfileForm } from './profile-form';

export function SettingsPanel({ theme }: { theme: Theme }) {
  const t = useTranslations('settings');
  return (
    <RequireSession>
      {(user: CurrentUser) => (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">
            {t('signedInAs', { username: user.username })} ·{' '}
            <Link href={`/u/${user.username}`} className="text-accent hover:underline">
              {t('viewProfile')}
            </Link>
          </p>
          <Card>
            <CardHeader>
              <CardTitle>{t('profileTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ProfileForm user={user} />
            </CardContent>
          </Card>
          <DeveloperCard user={user} />
          <Card>
            <CardHeader>
              <CardTitle>{t('appearanceTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ThemeToggle initial={theme} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('securityTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <p>{user.twoFactorEnabled ? t('twoFactorOn') : t('twoFactorOff')}</p>
              <Link href="/settings/security" className="text-sm text-accent hover:underline">
                {t('securityTitle')} →
              </Link>
            </CardContent>
          </Card>
        </div>
      )}
    </RequireSession>
  );
}
