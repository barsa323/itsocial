import { getTranslations } from 'next-intl/server';
import { AppShell } from '@/components/app-shell';
import { NotFoundCard } from '@/components/not-found-card';

export default async function NotFound() {
  const t = await getTranslations('common');
  return (
    <AppShell activePath="">
      <NotFoundCard title={t('notFoundTitle')} body={t('notFoundBody')} />
    </AppShell>
  );
}
