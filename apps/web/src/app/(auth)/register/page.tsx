import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Suspense } from 'react';
import { AuthCard } from '@/components/auth-card';
import { GoogleButton } from '@/components/google-button';
import { isGoogleEnabled } from '@/lib/server-env';
import { RegisterForm } from './register-form';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('auth'))('registerTitle') };
}

export default async function RegisterPage() {
  const t = await getTranslations('auth');
  return (
    <AuthCard
      title={t('registerTitle')}
      footer={
        <>
          {t('haveAccount')}{' '}
          <Link href="/login" className="text-accent hover:underline">
            {t('loginSubmit')}
          </Link>
        </>
      }
    >
      {isGoogleEnabled() ? (
        <Suspense>
          <GoogleButton />
        </Suspense>
      ) : null}
      <RegisterForm />
    </AuthCard>
  );
}
