import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { LoadFailed } from '@/components/load-failed';
import { PostList } from '@/components/post-list';
import { loadPosts, loadTag } from '@/lib/content';
import { FollowTagButton } from './follow-tag-button';

interface Props {
  params: Promise<{ name: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await params;
  return { title: `#${decodeURIComponent(name)}` };
}

export default async function TagPage({ params }: Props) {
  const name = decodeURIComponent((await params).name);
  const [tag, posts] = await Promise.all([loadTag(name), loadPosts({ tag: name })]);
  if (tag.status === 'not_found') notFound();
  if (tag.status === 'error') throw new Error('Tag could not be loaded');
  const t = await getTranslations('tags');

  return (
    <AppShell activePath="">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t('title', { name: tag.data.name })}
          </h1>
          <p className="text-sm text-muted">{t('postCount', { count: tag.data.postCount })}</p>
        </div>
        <FollowTagButton tagId={tag.data.id} />
      </header>
      {posts.status === 'ok' ? (
        <PostList
          initial={posts.data}
          path={`/posts?tag=${encodeURIComponent(tag.data.name)}`}
          empty={t('empty')}
        />
      ) : (
        <LoadFailed />
      )}
    </AppShell>
  );
}
