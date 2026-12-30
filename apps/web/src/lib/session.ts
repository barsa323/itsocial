import 'server-only';
import {
  AUTH_COOKIES,
  type CurrentUser,
  type PublicProfile,
  THEME_COOKIE,
  THEMES,
  type Theme,
} from '@itp/types';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { forwardedFor } from './forwarded';
import { getApiUrl } from './server-env';

/** The signed-in user for server rendering, from the access cookie. Asked once per request. */
export const getSessionUser = cache(async (): Promise<CurrentUser | null> => {
  const store = await cookies();
  const access = store.get(AUTH_COOKIES.access)?.value;
  if (!access) return null;
  try {
    const res = await fetch(`${getApiUrl()}/api/v1/me`, {
      headers: { ...(await forwardedFor()), Authorization: `Bearer ${access}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    return res.ok ? ((await res.json()) as CurrentUser) : null;
  } catch {
    return null;
  }
});

/** True when the browser says a session may exist (see AUTH_COOKIES.hint). */
export async function hasSessionHint(): Promise<boolean> {
  return (await cookies()).get(AUTH_COOKIES.hint)?.value === '1';
}

export async function getTheme(): Promise<Theme> {
  const value = (await cookies()).get(THEME_COOKIE)?.value;
  return (THEMES as readonly string[]).includes(value ?? '') ? (value as Theme) : 'dark';
}

export type ProfileResult =
  { status: 'ok'; profile: PublicProfile } | { status: 'not_found' } | { status: 'error' };

export async function fetchPublicProfile(username: string): Promise<ProfileResult> {
  try {
    const res = await fetch(`${getApiUrl()}/api/v1/users/${encodeURIComponent(username)}`, {
      headers: await forwardedFor(),
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (res.status === 404) return { status: 'not_found' };
    if (!res.ok) return { status: 'error' };
    return { status: 'ok', profile: (await res.json()) as PublicProfile };
  } catch {
    return { status: 'error' };
  }
}
