import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Suspense } from 'react';
import { AuthCard } from '@/components/auth-card';
import { GoogleFinish } from './google-finish';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('auth'))('googleTitle') };
}

/** Where the API sends people back from Google when something is left to ask. */
export default async function GooglePage() {
  const t = await getTranslations('auth');
  return (
    <AuthCard
      title={t('googleTitle')}
      footer={
        <Link href="/login" className="text-accent hover:underline">
          {t('backToLogin')}
        </Link>
      }
    >
      <Suspense>
        <GoogleFinish />
      </Suspense>
    </AuthCard>
  );
}
