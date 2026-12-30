import type { ServerEnv } from '@itp/config';
import { AUTH_COOKIES, type AuthTokens, BEARER_MODE_HEADER } from '@itp/types';
import type { CookieOptions, Request, Response } from 'express';

/** The refresh cookie is only sent to the auth endpoints, never to the rest of the API. */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export function baseOptions(env: ServerEnv): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.APP_ENV === 'staging' || env.APP_ENV === 'production',
    ...(env.AUTH_COOKIE_DOMAIN ? { domain: env.AUTH_COOKIE_DOMAIN } : {}),
  };
}

/** Mobile apps ask for tokens in the response body; browsers get httpOnly cookies. */
export function wantsBearer(req: Request): boolean {
  return req.headers[BEARER_MODE_HEADER] === 'bearer';
}

export function setAuthCookies(res: Response, tokens: AuthTokens, env: ServerEnv): void {
  res.cookie(AUTH_COOKIES.access, tokens.accessToken, {
    ...baseOptions(env),
    path: '/',
    maxAge: env.ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
  res.cookie(AUTH_COOKIES.refresh, tokens.refreshToken, {
    ...baseOptions(env),
    path: REFRESH_COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
  res.cookie(AUTH_COOKIES.hint, '1', {
    ...baseOptions(env),
    httpOnly: false,
    path: '/',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookies(res: Response, env: ServerEnv): void {
  res.clearCookie(AUTH_COOKIES.access, { ...baseOptions(env), path: '/' });
  res.clearCookie(AUTH_COOKIES.refresh, { ...baseOptions(env), path: REFRESH_COOKIE_PATH });
  res.clearCookie(AUTH_COOKIES.hint, { ...baseOptions(env), httpOnly: false, path: '/' });
}

export function readRefreshCookie(req: Request): string | undefined {
  return (req as { cookies?: Record<string, string> }).cookies?.[AUTH_COOKIES.refresh];
}
