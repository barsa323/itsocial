import { POST_TYPES, type PostType } from '@itp/types';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AppShell } from '@/components/app-shell';
import { PostEditor } from '@/components/post-editor';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('post'))('newTitle') };
}

export default async function NewPostPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string }>;
}) {
  const t = await getTranslations('post');
  const requested = (await searchParams).type;
  const type = (POST_TYPES as readonly string[]).includes(requested ?? '')
    ? (requested as PostType)
    : undefined;
  return (
    <AppShell activePath="">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{t('newTitle')}</h1>
      <PostEditor initialType={type} />
    </AppShell>
  );
}
