import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { PostView } from '@/components/post-view';
import { isUuid, loadPost } from '@/lib/content';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return {};
  const result = await loadPost(id);
  return result.status === 'ok'
    ? { title: result.data.title, description: result.data.excerpt }
    : {};
}

export default async function PostPage({ params }: Props) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const result = await loadPost(id);
  if (result.status === 'not_found') notFound();
  if (result.status === 'error') throw new Error('Post could not be loaded');
  // Questions live under /questions with their answers.
  if (result.data.type === 'question') redirect(`/questions/${id}`);
  return (
    <AppShell activePath="">
      <PostView post={result.data} />
    </AppShell>
  );
}
