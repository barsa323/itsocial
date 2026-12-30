import { APP_SLUG_PATTERN } from '@itp/types';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { AppManager } from '@/components/apps/app-manager';
import { getUploadLimits } from '@/lib/server-env';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('publish'))('title') };
}

export default async function ManageAppPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const { slug } = await params;
  if (!APP_SLUG_PATTERN.test(slug)) notFound();
  const created = (await searchParams).created === '1';
  return (
    <AppShell activePath="">
      <AppManager slug={slug} limits={getUploadLimits()} created={created} />
    </AppShell>
  );
}
