import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AppShell } from '@/components/app-shell';
import { NotificationsList } from '@/components/notifications-list';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('notifications'))('title') };
}

export default async function NotificationsPage() {
  const t = await getTranslations('notifications');
  return (
    <AppShell activePath="/notifications">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{t('title')}</h1>
      <NotificationsList />
    </AppShell>
  );
}
