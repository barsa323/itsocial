import { cn } from '@itp/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { getAppName } from '@/lib/server-env';
import { getTheme } from '@/lib/session';
import { AccountMenu } from './account-menu';
import { NotificationBell } from './notification-bell';
import { NAV_ITEMS } from './nav-items';
import { ThemeSwitch } from './theme-switch';
import { VerifyBanner } from './verify-banner';

interface AppShellProps {
  /** Path of the current page, to mark the active menu item. */
  activePath: string;
  children: ReactNode;
  /** Right column: suggestions and status. Hidden below the large breakpoint. */
  aside?: ReactNode;
}

/**
 * Three columns on wide screens: menu on the left, feed in the middle, suggestions on the right.
 * The theme switch, sign-in, notifications and the account menu sit in a bar across the top right,
 * on every screen.
 * On phones it becomes one column and the menu moves to the bottom.
 */
export async function AppShell({ activePath, children, aside }: AppShellProps) {
  const t = await getTranslations('nav');
  const tSearch = await getTranslations('search');
  const appName = getAppName();
  const theme = await getTheme();

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-7xl gap-6 px-4 pb-20 md:pb-6">
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-6 py-6 md:flex">
        <Link href="/" className="px-3 text-lg font-semibold tracking-tight text-fg">
          {appName}
        </Link>
        <form action="/search" role="search" className="px-1">
          <label htmlFor="shell-search" className="sr-only">
            {tSearch('label')}
          </label>
          <input
            id="shell-search"
            name="q"
            type="search"
            maxLength={100}
            placeholder={tSearch('shortPlaceholder')}
            title={tSearch('placeholder')}
            className="h-9 w-full rounded-md border border-border bg-card px-3 text-sm text-fg placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          />
        </form>
        <nav aria-label={t('mainMenu')} className="flex flex-col gap-1">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.href === activePath ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted transition-colors hover:bg-card hover:text-fg',
                item.href === activePath && 'bg-card text-fg',
              )}
            >
              {item.icon}
              {t(item.labelKey)}
            </Link>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex min-h-16 items-center py-3 justify-between gap-3 bg-bg/95 backdrop-blur md:justify-end">
          {/* On wider screens the name heads the left menu instead. */}
          <Link href="/" className="text-lg font-semibold tracking-tight text-fg md:hidden">
            {appName}
          </Link>
          <div className="flex items-center gap-2">
            <ThemeSwitch initial={theme} />
            <NotificationBell />
            <AccountMenu />
          </div>
        </header>
        <div className="flex flex-1 gap-6">
          <main className="min-w-0 flex-1 pb-6">
            <VerifyBanner />
            {children}
          </main>
          {aside ? (
            <aside className="hidden w-80 shrink-0 flex-col gap-4 pb-6 lg:flex">{aside}</aside>
          ) : null}
        </div>
      </div>

      <nav
        aria-label={t('mainMenu')}
        className="fixed inset-x-0 bottom-0 z-10 flex justify-around border-t border-border bg-bg/95 py-2 backdrop-blur md:hidden"
      >
        {NAV_ITEMS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            aria-current={item.href === activePath ? 'page' : undefined}
            className={cn(
              'flex flex-col items-center gap-1 px-4 py-1 text-xs text-muted',
              item.href === activePath && 'text-accent',
            )}
          >
            {item.icon}
            {t(item.labelKey)}
          </Link>
        ))}
      </nav>
    </div>
  );
}
