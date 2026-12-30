'use client';

import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import type { CurrentUser } from '@itp/types';
import { useSession } from './session-provider';

/**
 * Shows its content only to a signed-in user; sends visitors to the login page. This is for
 * convenience only: the API checks every permission again on its side.
 */
export function RequireSession({ children }: { children: (user: CurrentUser) => ReactNode }) {
  const t = useTranslations('common');
  const { status, user } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [status, router, pathname]);

  if (!user) return <p className="text-sm text-muted">{t('loading')}</p>;
  return <>{children(user)}</>;
}
