import type { PostType } from '@itp/types';
import { buttonVariants, Card } from '@itp/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { getSessionUser } from '@/lib/session';

/** The "write something" box at the top of a list. Shows why when the visitor cannot write yet. */
export async function ComposerCard({
  type,
  prompt,
  button,
}: {
  type?: PostType;
  prompt: string;
  button: string;
}) {
  const t = await getTranslations('post');
  const user = await getSessionUser();
  const href = type ? `/posts/new?type=${type}` : '/posts/new';
  return (
    <Card className="mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted">{prompt}</p>
      {!user ? (
        <Link
          href={`/login?next=${encodeURIComponent(href)}`}
          className={`${buttonVariants({ variant: 'secondary', size: 'sm' })} shrink-0`}
        >
          {t('loginToWrite')}
        </Link>
      ) : user.emailVerified ? (
        <Link href={href} className={`${buttonVariants({ size: 'sm' })} shrink-0`}>
          {button}
        </Link>
      ) : (
        <span className="text-xs text-muted">{t('verifyToWrite')}</span>
      )}
    </Card>
  );
}
