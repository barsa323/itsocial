import { SEARCH_QUERY_MAX, SEARCH_TYPES, type SearchResults, type SearchType } from '@itp/types';
import { Button, Input } from '@itp/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { AppCard } from '@/components/apps/app-card';
import { LoadFailed } from '@/components/load-failed';
import { PostCard } from '@/components/post-card';
import { TagResults, UserResult } from '@/components/search/search-items';
import { SearchMore } from '@/components/search/search-more';
import { LinkTabs } from '@/components/tabs';
import { listPath, loadSearch } from '@/lib/content';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('search'))('title') };
}

const href = (q: string, type: SearchType) =>
  listPath('/search', { q, type: type === 'all' ? undefined : type });

function Section({
  title,
  more,
  children,
}: {
  title: string;
  more: { href: string; label: string } | null;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {more ? (
          <Link href={more.href} className="text-sm text-accent hover:underline">
            {more.label}
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function Overview({ q, data, t }: { q: string; data: SearchResults; t: (key: string) => string }) {
  const seeAll = (type: SearchType) => ({ href: href(q, type), label: t('search.seeAll') });
  return (
    <div className="flex flex-col gap-6">
      {data.questions.length > 0 ? (
        <Section title={t('search.types.questions')} more={seeAll('questions')}>
          {data.questions.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </Section>
      ) : null}
      {data.posts.length > 0 ? (
        <Section title={t('search.types.posts')} more={seeAll('posts')}>
          {data.posts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </Section>
      ) : null}
      {data.apps.length > 0 ? (
        <Section title={t('search.types.apps')} more={seeAll('apps')}>
          {data.apps.map((app) => (
            <AppCard key={app.id} app={app} />
          ))}
        </Section>
      ) : null}
      {data.users.length > 0 ? (
        <Section title={t('search.types.users')} more={seeAll('users')}>
          {data.users.map((user) => (
            <UserResult key={user.id} user={user} />
          ))}
        </Section>
      ) : null}
      {data.tags.length > 0 ? (
        <Section title={t('search.types.tags')} more={null}>
          <TagResults tags={data.tags} />
        </Section>
      ) : null}
    </div>
  );
}

/** /search?q=&type= : one search box for everything (task A7: GET /search?q=&type=). */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; type?: string }>;
}) {
  const t = await getTranslations();
  const params = await searchParams;
  const q = (params.q ?? '').trim().slice(0, SEARCH_QUERY_MAX);
  const type: SearchType = (SEARCH_TYPES as readonly string[]).includes(params.type ?? '')
    ? (params.type as SearchType)
    : 'all';
  const result = q ? await loadSearch(q, type) : null;
  const empty = t('search.empty', { q });
  const nothing =
    result?.status === 'ok' &&
    ['posts', 'questions', 'apps', 'users', 'tags'].every(
      (k) => (result.data[k as keyof SearchResults] as unknown[]).length === 0,
    );

  return (
    <AppShell activePath="/search">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{t('search.title')}</h1>
      <form action="/search" role="search" className="mb-2 flex gap-2">
        <label htmlFor="search-q" className="sr-only">
          {t('search.label')}
        </label>
        <Input
          id="search-q"
          name="q"
          type="search"
          defaultValue={q}
          placeholder={t('search.placeholder')}
          maxLength={SEARCH_QUERY_MAX}
        />
        {type !== 'all' ? <input type="hidden" name="type" value={type} /> : null}
        <Button type="submit">{t('search.submit')}</Button>
      </form>
      <p className="mb-4 text-xs text-muted">{t('search.hint')}</p>

      {q ? (
        <LinkTabs
          label={t('search.title')}
          tabs={SEARCH_TYPES.map((tt) => ({
            href: href(q, tt),
            label: t(`search.types.${tt}`),
            active: tt === type,
          }))}
        />
      ) : null}

      {!result ? (
        <p className="py-8 text-center text-sm text-muted">{t('search.prompt')}</p>
      ) : result.status !== 'ok' ? (
        <LoadFailed />
      ) : type === 'all' ? (
        nothing ? (
          <p className="py-8 text-center text-sm text-muted">{empty}</p>
        ) : (
          <Overview q={q} data={result.data} t={t} />
        )
      ) : type === 'tags' ? (
        result.data.tags.length > 0 ? (
          <TagResults tags={result.data.tags} />
        ) : (
          <p className="py-8 text-center text-sm text-muted">{empty}</p>
        )
      ) : (
        <SearchMore
          key={href(q, type)}
          type={type}
          initial={result.data}
          path={listPath('/search', { q, type })}
          empty={empty}
        />
      )}
    </AppShell>
  );
}
