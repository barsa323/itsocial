import { getTranslations } from 'next-intl/server';
import { AppShell } from '@/components/app-shell';
import { NotFoundCard } from '@/components/not-found-card';

export default async function PostNotFound() {
  const t = await getTranslations('post');
  return (
    <AppShell activePath="">
      <NotFoundCard title={t('notFoundTitle')} body={t('notFoundBody')} />
    </AppShell>
  );
}
