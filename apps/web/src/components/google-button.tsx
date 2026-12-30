'use client';

import { safeNextPath } from '@itp/types';
import { buttonVariants, cn } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';

/**
 * "Continue with Google" and the line that separates it from the email form. A plain link, not
 * next/link: the address is the API's, which redirects to Google, and must not be prefetched.
 */
export function GoogleButton() {
  const t = useTranslations('auth');
  const next = safeNextPath(useSearchParams().get('next'));
  return (
    <>
      <a
        href={`/api/v1/auth/google/start?next=${encodeURIComponent(next)}`}
        className={cn(buttonVariants({ variant: 'secondary' }), 'w-full')}
      >
        {t('google')}
      </a>
      <div className="flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-border" />
        {t('or')}
        <span className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}
