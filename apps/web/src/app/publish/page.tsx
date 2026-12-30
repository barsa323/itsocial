import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AppShell } from '@/components/app-shell';
import { PublishHome } from '@/components/apps/publish-home';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('publish'))('title') };
}

export default async function PublishPage() {
  const t = await getTranslations('publish');
  return (
    <AppShell activePath="">
      <h1 className="mb-2 text-2xl font-semibold tracking-tight">{t('title')}</h1>
      <p className="mb-4 text-sm text-muted">{t('intro')}</p>
      <PublishHome />
    </AppShell>
  );
}
