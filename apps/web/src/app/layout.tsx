import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/components/session-provider';
import { getAppName } from '@/lib/server-env';
import { getSessionUser, getTheme, hasSessionHint } from '@/lib/session';
import './globals.css';

// "cyrillic-ext" holds the Mongolian letters Ө ө Ү ү; plain "cyrillic" does not.
const inter = Inter({
  subsets: ['latin', 'cyrillic', 'cyrillic-ext'],
  variable: '--font-inter',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin', 'cyrillic', 'cyrillic-ext'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('meta');
  const appName = getAppName();
  return {
    title: { default: appName, template: `%s · ${appName}` },
    description: t('description'),
  };
}

/** The browser's own bars (on phones) take the page's background colour. */
export async function generateViewport(): Promise<Viewport> {
  return { themeColor: (await getTheme()) === 'light' ? '#f7f8fa' : '#0f1115' };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [theme, user, hint] = await Promise.all([getTheme(), getSessionUser(), hasSessionHint()]);
  return (
    <html lang="mn" data-theme={theme} className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="bg-bg font-sans text-fg antialiased">
        <NextIntlClientProvider>
          <SessionProvider initialUser={user} maybeSignedIn={hint}>
            {children}
          </SessionProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
