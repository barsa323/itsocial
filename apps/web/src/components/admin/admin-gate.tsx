'use client';

import type { CurrentUser } from '@itp/types';
import { buttonVariants } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { FormMessage } from '../form-message';
import { RequireSession } from '../require-session';

export const isStaff = (user: CurrentUser) =>
  user.roles.includes('moderator') || user.roles.includes('platform_admin');

/**
 * The moderator panel's door. It only helps people find their way: the API checks the
 * moderator role and the two-factor session on every request.
 */
export function AdminGate({ children }: { children: (user: CurrentUser) => ReactNode }) {
  const t = useTranslations('admin');
  const tNav = useTranslations('nav');
  return (
    <RequireSession>
      {(user) => {
        if (!isStaff(user)) return <FormMessage kind="error">{t('noAccess')}</FormMessage>;
        if (!user.sessionMfa) {
          return (
            <div className="flex flex-col items-start gap-3">
              <FormMessage kind="error">{t('needMfa')}</FormMessage>
              <Link href="/settings/security" className={buttonVariants({ size: 'sm' })}>
                {tNav('security')}
              </Link>
            </div>
          );
        }
        return children(user);
      }}
    </RequireSession>
  );
}
