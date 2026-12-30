'use client';

import type { ApiError } from '@itp/types';

/**
 * Browser-side API calls. They go to /api/v1 on the web app's own origin, which forwards them to
 * the API, so the auth cookies are first-party and no cross-origin request is needed.
 */
export const API_BASE = '/api/v1';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
    this.name = 'ApiRequestError';
  }
}

async function send(path: string, init: { method?: string; body?: unknown }): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: init.body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: 'no-store',
  });
}

let refreshing: Promise<boolean> | null = null;

/** Exchanges the refresh cookie for new tokens. Parallel callers share one request. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= send('/auth/refresh', { method: 'POST', body: {} })
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

async function toError(res: Response): Promise<ApiRequestError> {
  try {
    const body = (await res.json()) as Partial<ApiError>;
    return new ApiRequestError(res.status, body.code ?? 'INTERNAL_ERROR', body.details);
  } catch {
    return new ApiRequestError(res.status, 'INTERNAL_ERROR');
  }
}

/**
 * Calls the API and returns the JSON body (undefined for 204). An expired access token is
 * refreshed once and the call repeated; auth endpoints themselves are never retried.
 */
export async function apiFetch<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  let res = await send(path, init);
  if (res.status === 401 && !path.startsWith('/auth/') && (await refreshSession())) {
    res = await send(path, init);
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
