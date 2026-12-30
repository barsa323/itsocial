import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AppShell } from '@/components/app-shell';
import { ComposerCard } from '@/components/composer-card';
import { LoadFailed } from '@/components/load-failed';
import { PopularTags } from '@/components/popular-tags';
import { PostList } from '@/components/post-list';
import { LinkTabs } from '@/components/tabs';
import { loadPosts } from '@/lib/content';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('questions'))('title') };
}

export default async function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const t = await getTranslations('questions');
  const unanswered = (await searchParams).tab === 'unanswered';
  const result = await loadPosts({ type: 'question', unanswered });

  return (
    <AppShell activePath="/questions" aside={<PopularTags />}>
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{t('title')}</h1>
      <ComposerCard type="question" prompt={t('ask')} button={t('ask')} />
      <LinkTabs
        label={t('title')}
        tabs={[
          { href: '/questions', label: t('tabLatest'), active: !unanswered },
          { href: '/questions?tab=unanswered', label: t('tabUnanswered'), active: unanswered },
        ]}
      />
      {result.status === 'ok' ? (
        <PostList
          key={String(unanswered)}
          initial={result.data}
          path={`/posts?type=question${unanswered ? '&unanswered=true' : ''}`}
          empty={t('empty')}
        />
      ) : (
        <LoadFailed />
      )}
    </AppShell>
  );
}
