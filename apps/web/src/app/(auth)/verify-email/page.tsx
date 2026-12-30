import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AuthCard } from '@/components/auth-card';
import { VerifyEmail } from './verify-email';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('auth'))('verifyTitle'), referrer: 'no-referrer' };
}

export default async function VerifyEmailPage() {
  const t = await getTranslations('auth');
  return (
    <AuthCard title={t('verifyTitle')}>
      <VerifyEmail />
    </AuthCard>
  );
}
