import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AdminPage } from '@/components/admin/admin-page';
import { ReviewQueue } from '@/components/apps/review-queue';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('review'))('title') };
}

export default async function ReviewPage() {
  const t = await getTranslations('review');
  return (
    <AdminPage tab="review">
      <p className="mb-4 text-sm text-muted">{t('intro')}</p>
      <ReviewQueue />
    </AdminPage>
  );
}
