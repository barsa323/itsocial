import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AppShell } from '@/components/app-shell';
import { TwoFactorPanel } from './two-factor-panel';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('settings'))('securityTitle') };
}

export default async function SecurityPage() {
  const t = await getTranslations('settings');
  return (
    <AppShell activePath="/settings/security">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{t('securityTitle')}</h1>
      <TwoFactorPanel />
    </AppShell>
  );
}
