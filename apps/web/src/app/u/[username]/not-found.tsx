import { buttonVariants, Card, CardContent, CardHeader } from '@itp/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';

export default async function ProfileNotFound() {
  const t = await getTranslations();
  return (
    <AppShell activePath="">
      <Card>
        <CardHeader>
          <h1 className="text-xl font-semibold">{t('profile.notFoundTitle')}</h1>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-4">
          <p>{t('profile.notFoundBody')}</p>
          <Link href="/" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
            {t('common.backHome')}
          </Link>
        </CardContent>
      </Card>
    </AppShell>
  );
}
