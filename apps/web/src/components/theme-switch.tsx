'use client';

import type { Theme } from '@itp/types';
import { useTranslations } from 'next-intl';
import { useTheme } from '@/lib/theme';

/** Sun or moon button in the top bar: switches between the dark and the light theme. */
export function ThemeSwitch({ initial }: { initial: Theme }) {
  const t = useTranslations('nav');
  const [theme, setTheme] = useTheme(initial);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  const label = t(next === 'light' ? 'themeToLight' : 'themeToDark');

  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={label}
      title={label}
      data-testid="theme-switch"
      className="inline-flex items-center rounded-md p-2 text-muted transition-colors hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {theme === 'dark' ? (
          // Sun: shown in the dark theme, leads to the light one.
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </>
        ) : (
          // Moon: shown in the light theme, leads to the dark one.
          <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
        )}
      </svg>
    </button>
  );
}
