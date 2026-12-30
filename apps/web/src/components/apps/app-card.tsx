import type { AppSummary } from '@itp/types';
import { Badge, Card } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

/** One app in the catalogue. Text comes from the API as plain text; React escapes it. */
export function AppCard({ app }: { app: AppSummary }) {
  const t = useTranslations();
  return (
    <Card className="flex flex-col gap-2 p-4" data-testid="app-card">
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{t(`appCategories.${app.category}`)}</Badge>
        {app.latestVersion ? (
          <span className="text-xs text-muted">
            {t('apps.latestVersion', { version: app.latestVersion })}
          </span>
        ) : null}
      </div>
      <h2 className="text-lg font-semibold leading-snug tracking-tight">
        <Link href={`/apps/${app.slug}`} className="hover:underline">
          {app.name}
        </Link>
      </h2>
      <p className="text-sm text-fg/90">{app.summary}</p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <Link href={`/u/${app.owner.username}`} className="hover:underline">
          {app.owner.displayName}
          {app.owner.verifiedDeveloper ? (
            <span className="ml-1 text-accent" title={t('badges.verifiedDeveloper')}>
              ✓
            </span>
          ) : null}
        </Link>
        {app.platforms.length > 0 ? (
          <span>{app.platforms.map((p) => t(`platforms.${p}`)).join(', ')}</span>
        ) : null}
        {app.downloadUsers > 0 ? (
          <span>{t('apps.downloadUsers', { count: app.downloadUsers })}</span>
        ) : null}
      </p>
    </Card>
  );
}
