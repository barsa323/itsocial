import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { AuthCard } from '@/components/auth-card';
import { GoogleButton } from '@/components/google-button';
import { isGoogleEnabled } from '@/lib/server-env';
import { Suspense } from 'react';
import { LoginForm } from './login-form';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('auth'))('loginTitle') };
}

export default async function LoginPage() {
  const t = await getTranslations('auth');
  return (
    <AuthCard
      title={t('loginTitle')}
      footer={
        <>
          {t('noAccount')}{' '}
          <Link href="/register" className="text-accent hover:underline">
            {t('registerSubmit')}
          </Link>
        </>
      }
    >
      <Suspense>
        {isGoogleEnabled() ? <GoogleButton /> : null}
        <LoginForm />
      </Suspense>
    </AuthCard>
  );
}
