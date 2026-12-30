'use client';

import type { CurrentUser } from '@itp/types';
import { useRouter } from 'next/navigation';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { apiFetch, ApiRequestError, refreshSession } from '@/lib/api-client';

type SessionStatus = 'loading' | 'authenticated' | 'anonymous';

interface SessionValue {
  status: SessionStatus;
  user: CurrentUser | null;
  /** Replace the user after an action that returns the updated account. */
  setUser(user: CurrentUser | null): void;
  /** Reload the account from the API. */
  reload(): Promise<void>;
  logout(): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({
  initialUser,
  maybeSignedIn,
  children,
}: {
  initialUser: CurrentUser | null;
  /** The server saw no valid access token but a session hint: try a refresh in the browser. */
  maybeSignedIn: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [user, setUserState] = useState<CurrentUser | null>(initialUser);
  const [status, setStatus] = useState<SessionStatus>(
    initialUser ? 'authenticated' : maybeSignedIn ? 'loading' : 'anonymous',
  );

  const setUser = useCallback((next: CurrentUser | null) => {
    setUserState(next);
    setStatus(next ? 'authenticated' : 'anonymous');
  }, []);

  const reload = useCallback(async () => {
    try {
      setUser(await apiFetch<CurrentUser>('/me'));
    } catch (error) {
      if (error instanceof ApiRequestError && (error.status === 401 || error.status === 403))
        setUser(null);
      else setStatus((s) => (s === 'loading' ? 'anonymous' : s));
    }
  }, [setUser]);

  useEffect(() => {
    if (initialUser || !maybeSignedIn) return;
    void (async () => {
      if (await refreshSession()) {
        await reload();
        // Server-rendered parts of the page can now see the new access cookie.
        router.refresh();
      } else {
        setUser(null);
      }
    })();
  }, [initialUser, maybeSignedIn, reload, router, setUser]);

  const logout = useCallback(async () => {
    try {
      await apiFetch<void>('/auth/logout', { method: 'POST', body: {} });
    } finally {
      setUser(null);
      router.push('/');
      router.refresh();
    }
  }, [router, setUser]);

  const value = useMemo(
    () => ({ status, user, setUser, reload, logout }),
    [status, user, setUser, reload, logout],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
