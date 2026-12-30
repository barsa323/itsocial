'use client';

import { THEME_COOKIE, type Theme } from '@itp/types';
import { useEffect, useState } from 'react';

/** Sent on window when the theme changes, so every switch on the page shows the same choice. */
const THEME_CHANGED = 'itp:theme-changed';

/**
 * Applies a theme at once and keeps it for a year in a cookie, which the server reads to render
 * the next page in the same theme (app/layout.tsx). Dark is the default.
 */
export function applyTheme(next: Theme): void {
  document.documentElement.dataset.theme = next;
  document.cookie = `${THEME_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
  window.dispatchEvent(new CustomEvent<Theme>(THEME_CHANGED, { detail: next }));
}

/** The current theme, starting from the server's value and following changes made anywhere. */
export function useTheme(initial: Theme): [Theme, (next: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => {
    const onChange = (event: Event) => setTheme((event as CustomEvent<Theme>).detail);
    window.addEventListener(THEME_CHANGED, onChange);
    return () => window.removeEventListener(THEME_CHANGED, onChange);
  }, []);
  return [theme, applyTheme];
}
