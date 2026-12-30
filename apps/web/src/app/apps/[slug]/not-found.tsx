import { useTranslations } from 'next-intl';
import { AppShell } from '@/components/app-shell';
import { NotFoundCard } from '@/components/not-found-card';

export default function AppNotFound() {
  const t = useTranslations('apps');
  return (
    <AppShell activePath="/apps">
      <NotFoundCard title={t('notFoundTitle')} body={t('notFoundBody')} />
    </AppShell>
  );
}
