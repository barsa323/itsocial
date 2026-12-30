import { buttonVariants, Card, CardContent, CardHeader } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

export function NotFoundCard({ title, body }: { title: string; body: string }) {
  const t = useTranslations('common');
  return (
    <Card>
      <CardHeader>
        <h1 className="text-xl font-semibold">{title}</h1>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        <p>{body}</p>
        <Link href="/" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
          {t('backHome')}
        </Link>
      </CardContent>
    </Card>
  );
}
