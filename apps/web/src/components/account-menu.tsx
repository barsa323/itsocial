'use client';

import { buttonVariants, cn } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSession } from './session-provider';

/** In the top bar: sign-in links for visitors; profile, settings and sign-out for members. */
export function AccountMenu() {
  const t = useTranslations('nav');
  const { status, user, logout } = useSession();

  if (status === 'loading') return <div aria-hidden="true" className="h-9" />;
  if (!user) {
    return (
      <div className="flex gap-2">
        <Link href="/login" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
          {t('login')}
        </Link>
        <Link href="/register" className={buttonVariants({ size: 'sm' })}>
          {t('register')}
        </Link>
      </div>
    );
  }
  return (
    <details className="group relative">
      <summary
        className={cn(
          buttonVariants({ variant: 'ghost', size: 'sm' }),
          'cursor-pointer list-none [&::-webkit-details-marker]:hidden',
        )}
        aria-label={t('account')}
      >
        <span className="truncate font-medium text-fg">@{user.username}</span>
      </summary>
      <div className="absolute right-0 z-20 mt-1 flex w-48 flex-col rounded-md border border-border bg-card p-1 shadow-lg">
        <Link href={`/u/${user.username}`} className="rounded px-3 py-2 text-sm hover:bg-border/60">
          {t('profile')}
        </Link>
        {user.roles.includes('developer') ? (
          <Link href="/publish" className="rounded px-3 py-2 text-sm hover:bg-border/60">
            {t('publish')}
          </Link>
        ) : null}
        {user.roles.includes('moderator') || user.roles.includes('platform_admin') ? (
          <Link href="/admin" className="rounded px-3 py-2 text-sm hover:bg-border/60">
            {t('admin')}
          </Link>
        ) : null}
        <Link href="/settings" className="rounded px-3 py-2 text-sm hover:bg-border/60">
          {t('settings')}
        </Link>
        <Link href="/settings/security" className="rounded px-3 py-2 text-sm hover:bg-border/60">
          {t('security')}
        </Link>
        <button
          type="button"
          onClick={() => void logout()}
          className="rounded px-3 py-2 text-left text-sm text-danger hover:bg-border/60"
        >
          {t('logout')}
        </button>
      </div>
    </details>
  );
}
