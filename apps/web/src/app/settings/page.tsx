import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AppShell } from '@/components/app-shell';
import { getTheme } from '@/lib/session';
import { SettingsPanel } from './settings-panel';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('settings'))('title') };
}

export default async function SettingsPage() {
  const t = await getTranslations('settings');
  return (
    <AppShell activePath="/settings">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{t('title')}</h1>
      <SettingsPanel theme={await getTheme()} />
    </AppShell>
  );
}
