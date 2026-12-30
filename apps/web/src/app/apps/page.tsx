import { APP_CATEGORIES, APP_SORTS, type AppCategory, type AppSort } from '@itp/types';
import { Button, cn, Input } from '@itp/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { AppList } from '@/components/apps/app-list';
import { LoadFailed } from '@/components/load-failed';
import { LinkTabs } from '@/components/tabs';
import { listPath, loadApps } from '@/lib/content';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('apps'))('title') };
}

interface Filters {
  category?: AppCategory;
  q?: string;
  sort?: AppSort;
}

function href(filters: Filters): string {
  return listPath('/apps', {
    category: filters.category,
    q: filters.q,
    sort: filters.sort === 'new' ? undefined : filters.sort,
  });
}

export default async function AppsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; q?: string; sort?: string }>;
}) {
  const t = await getTranslations();
  const params = await searchParams;
  const filters: Filters = {
    category: (APP_CATEGORIES as readonly string[]).includes(params.category ?? '')
      ? (params.category as AppCategory)
      : undefined,
    q: params.q?.trim().slice(0, 100) || undefined,
    sort: (APP_SORTS as readonly string[]).includes(params.sort ?? '')
      ? (params.sort as AppSort)
      : 'new',
  };
  const result = await loadApps(filters);

  return (
    <AppShell activePath="/apps">
      <h1 className="mb-2 text-2xl font-semibold tracking-tight">{t('apps.title')}</h1>
      <p className="mb-4 text-sm text-muted">{t('apps.intro')}</p>

      <form action="/apps" role="search" className="mb-4 flex gap-2">
        <label htmlFor="q" className="sr-only">
          {t('apps.searchPlaceholder')}
        </label>
        <Input
          id="q"
          name="q"
          type="search"
          defaultValue={filters.q}
          placeholder={t('apps.searchPlaceholder')}
          maxLength={100}
        />
        {filters.category ? <input type="hidden" name="category" value={filters.category} /> : null}
        {filters.sort !== 'new' ? <input type="hidden" name="sort" value={filters.sort} /> : null}
        <Button type="submit" variant="secondary">
          {t('apps.search')}
        </Button>
      </form>

      <nav aria-label={t('apps.category')} className="mb-4 flex flex-wrap gap-2">
        {[undefined, ...APP_CATEGORIES].map((category) => (
          <Link
            key={category ?? 'all'}
            href={href({ ...filters, category })}
            aria-current={filters.category === category ? 'page' : undefined}
            className={cn(
              'rounded-full border px-3 py-1 text-xs',
              filters.category === category
                ? 'border-accent text-fg'
                : 'border-border text-muted hover:text-fg',
            )}
          >
            {category ? t(`appCategories.${category}`) : t('apps.allCategories')}
          </Link>
        ))}
      </nav>

      <LinkTabs
        label={t('apps.title')}
        tabs={[
          {
            href: href({ ...filters, sort: 'new' }),
            label: t('apps.sortNew'),
            active: filters.sort === 'new',
          },
          {
            href: href({ ...filters, sort: 'popular' }),
            label: t('apps.sortPopular'),
            active: filters.sort === 'popular',
          },
        ]}
      />

      {result.status === 'ok' ? (
        <AppList
          key={href(filters)}
          initial={result.data}
          path={listPath('/apps', { category: filters.category, q: filters.q, sort: filters.sort })}
          empty={filters.q || filters.category ? t('apps.emptySearch') : t('apps.empty')}
        />
      ) : (
        <LoadFailed />
      )}
    </AppShell>
  );
}
