import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { PostEditor } from '@/components/post-editor';
import { isUuid, loadPost } from '@/lib/content';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('post'))('editTitle') };
}

/** Only the author sees the form; the API refuses edits from anyone else in any case. */
export default async function EditPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const result = await loadPost(id);
  if (result.status === 'not_found' || (result.status === 'ok' && !result.data.viewerIsAuthor))
    notFound();
  if (result.status === 'error') throw new Error('Post could not be loaded');
  const t = await getTranslations('post');
  return (
    <AppShell activePath="">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{t('editTitle')}</h1>
      <PostEditor post={result.data} />
    </AppShell>
  );
}
