import { Card, CardContent } from '@itp/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { connection } from 'next/server';
import { AppShell } from '@/components/app-shell';
import { ComposerCard } from '@/components/composer-card';
import { GettingStarted } from '@/components/getting-started';
import { LoadFailed } from '@/components/load-failed';
import { PopularTags } from '@/components/popular-tags';
import { PostList } from '@/components/post-list';
import { SystemStatusCard } from '@/components/system-status-card';
import { LinkTabs } from '@/components/tabs';
import { fetchApiHealth } from '@/lib/api';
import { loadFeed } from '@/lib/content';
import { getAppName } from '@/lib/server-env';
import { getSessionUser } from '@/lib/session';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  // Rendered per request: the app name comes from runtime configuration and the feed is live.
  await connection();
  const t = await getTranslations();
  const tab = (await searchParams).tab === 'following' ? 'following' : 'latest';
  const user = await getSessionUser();
  const [feed, health] = await Promise.all([
    tab === 'following' && !user ? null : loadFeed(tab),
    fetchApiHealth(),
  ]);

  return (
    <AppShell
      activePath="/"
      aside={
        <>
          <PopularTags />
          <SystemStatusCard state={health} />
        </>
      }
    >
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{t('feed.title')}</h1>
      {!user ? (
        <Card className="mb-4">
          <CardContent className="text-base text-fg">
            {t('home.intro', { appName: getAppName() })}
          </CardContent>
        </Card>
      ) : null}
      <ComposerCard prompt={t('feed.composerPrompt')} button={t('feed.composerButton')} />
      <LinkTabs
        label={t('feed.title')}
        tabs={[
          { href: '/', label: t('feed.tabLatest'), active: tab === 'latest' },
          { href: '/?tab=following', label: t('feed.tabFollowing'), active: tab === 'following' },
        ]}
      />
      {feed === null ? (
        <p className="py-8 text-center text-sm text-muted">
          <Link href="/login?next=%2F%3Ftab%3Dfollowing" className="text-accent hover:underline">
            {t('feed.loginForFollowing')}
          </Link>
        </p>
      ) : feed.status === 'ok' && tab === 'latest' && feed.data.items.length === 0 ? (
        <GettingStarted />
      ) : feed.status === 'ok' ? (
        <PostList
          key={tab}
          initial={feed.data}
          path={`/feed?tab=${tab}`}
          empty={tab === 'following' ? t('feed.emptyFollowing') : t('feed.empty')}
        />
      ) : (
        <LoadFailed />
      )}
      <div className="mt-4 lg:hidden">
        <SystemStatusCard state={health} />
      </div>
    </AppShell>
  );
}
