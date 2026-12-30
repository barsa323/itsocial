'use client';

import { type LoginResponse, safeNextPath } from '@itp/types';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import { useSession } from './session-provider';

/** After any kind of sign-in: show the member as signed in and go on to ?next=. */
export function useFinishLogin(): (result: LoginResponse) => void {
  const router = useRouter();
  const params = useSearchParams();
  const { setUser } = useSession();
  return useCallback(
    (result) => {
      if (result.status !== 'authenticated') return;
      setUser(result.user);
      router.push(safeNextPath(params.get('next')));
      router.refresh();
    },
    [params, router, setUser],
  );
}
