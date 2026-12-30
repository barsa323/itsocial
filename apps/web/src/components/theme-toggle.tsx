'use client';

import type { Theme } from '@itp/types';
import { Button } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useTheme } from '@/lib/theme';

/** The theme choice on the settings page; the top bar's switch changes the same setting. */
export function ThemeToggle({ initial }: { initial: Theme }) {
  const t = useTranslations('settings');
  const [theme, choose] = useTheme(initial);

  return (
    <div role="radiogroup" aria-label={t('appearanceTitle')} className="flex gap-2">
      {(['dark', 'light'] as const).map((option) => (
        <Button
          key={option}
          role="radio"
          aria-checked={theme === option}
          variant={theme === option ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => choose(option)}
        >
          {t(option === 'dark' ? 'themeDark' : 'themeLight')}
        </Button>
      ))}
    </div>
  );
}
