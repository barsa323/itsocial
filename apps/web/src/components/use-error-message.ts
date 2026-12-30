'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { ApiRequestError } from '@/lib/api-client';

/** Turns any thrown error into a Mongolian message from mn.json "errors". */
export function useErrorMessage(): (error: unknown) => string {
  const t = useTranslations('errors');
  return useCallback(
    (error: unknown) => {
      const code = error instanceof ApiRequestError ? error.code : 'INTERNAL_ERROR';
      return t.has(code) ? t(code) : t('INTERNAL_ERROR');
    },
    [t],
  );
}
