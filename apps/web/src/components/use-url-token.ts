'use client';

import { useEffect, useState } from 'react';

/**
 * Reads ?token= once and removes it from the address bar and history straight away, so it does
 * not linger in the browser history, screenshots or shared links. Pages using this also send
 * Referrer-Policy: no-referrer (next.config.ts).
 *
 * undefined while reading, null when the link had no token.
 */
export function useUrlToken(): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const url = new URL(window.location.href);
    const value = url.searchParams.get('token');
    if (value) {
      url.searchParams.delete('token');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    // StrictMode runs effects twice in development; keep the first value read.
    setToken((current) => (current === undefined ? value : current));
  }, []);
  return token;
}
