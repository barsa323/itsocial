import { APP_SLUG_PATTERN, type AppDetail } from '@itp/types';
import { Badge, buttonVariants, Card, CardContent, CardHeader } from '@itp/ui';
import type { Metadata } from 'next';
import { formatDate } from '@itp/i18n';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { DownloadButton } from '@/components/apps/download-button';
import { GithubNotice } from '@/components/apps/github-notice';
import { ReportButton } from '@/components/report-button';
import { Markdown } from '@/components/markdown';
import { formatBytes } from '@/lib/bytes';
import { loadApp } from '@/lib/content';

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  if (!APP_SLUG_PATTERN.test(slug)) return {};
  const result = await loadApp(slug);
  return result.status === 'ok'
    ? { title: result.data.name, description: result.data.summary }
    : {};
}

export default async function AppPage({ params }: Props) {
  const { slug } = await params;
  if (!APP_SLUG_PATTERN.test(slug)) notFound();
  const result = await loadApp(slug);
  if (result.status === 'not_found') notFound();
  if (result.status === 'error') throw new Error('App could not be loaded');
  const app: AppDetail = result.data;
  const t = await getTranslations();

  // The page shows what the public sees; the owner manages every version on /publish.
  const published = app.versions.filter((v) => v.status === 'published');
  const latest = published[0];
  const hasUploads = latest?.files.some((file) => file.githubRepository === null) ?? false;

  return (
    <AppShell activePath="/apps">
      <article className="flex flex-col gap-4">
        <header className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{t(`appCategories.${app.category}`)}</Badge>
            {app.latestVersion ? (
              <span className="text-xs text-muted">
                {t('apps.latestVersion', { version: app.latestVersion })}
              </span>
            ) : null}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{app.name}</h1>
          <p className="text-fg/90">{app.summary}</p>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <Link href={`/u/${app.owner.username}`} className="font-medium text-fg hover:underline">
              {app.owner.displayName}
            </Link>
            {app.owner.verifiedDeveloper ? (
              <span className="text-xs text-accent">✓ {t('badges.verifiedDeveloper')}</span>
            ) : null}
            {app.downloadUsers > 0 ? (
              <span>{t('apps.downloadUsers', { count: app.downloadUsers })}</span>
            ) : null}
            {app.status === 'published' ? (
              <ReportButton targetType="app" targetId={app.id} ownerId={app.owner.id} />
            ) : null}
            {app.viewerIsOwner ? (
              <Link
                href={`/publish/${app.slug}`}
                className={buttonVariants({ variant: 'secondary', size: 'sm' })}
              >
                {t('apps.manage')}
              </Link>
            ) : null}
          </p>
          {app.status !== 'published' ? (
            <p
              role="status"
              className="rounded-md border border-border px-3 py-2 text-sm text-muted"
            >
              {app.status === 'removed' ? t('apps.removedNotice') : t('apps.draftNotice')}
            </p>
          ) : null}
        </header>

        <Card>
          <CardHeader>
            <h2 className="text-lg font-semibold">{t('apps.downloadsTitle')}</h2>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {latest ? (
              <>
                <div className="flex flex-col gap-1">
                  <p className="text-sm">
                    <span className="font-medium">{latest.version}</span>
                    {latest.publishedAt ? (
                      <span className="text-muted">
                        {' · '}
                        {t('apps.publishedAt', {
                          date: formatDate(latest.publishedAt),
                        })}
                      </span>
                    ) : null}
                  </p>
                  {hasUploads ? (
                    <>
                      <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                        <Badge className="border-accent/60 text-accent">
                          {t('badges.virusScanned')}
                        </Badge>
                        <span data-testid="virus-note">{t('badges.virusScannedNote')}</span>
                      </p>
                      <p className="text-xs text-muted">{t('apps.downloadNotice')}</p>
                    </>
                  ) : null}
                </div>
                <ul className="flex flex-col divide-y divide-border">
                  {latest.files.map((file) => (
                    <li
                      key={file.id}
                      className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between"
                      data-testid="download-file"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <p className="text-sm font-medium">
                          {t(`platforms.${file.platform}`)} · {file.fileName}
                        </p>
                        {file.size !== null ? (
                          <p className="text-xs text-muted">
                            {t('apps.size')}: {formatBytes(file.size)}
                          </p>
                        ) : null}
                        {file.githubRepository ? (
                          <GithubNotice
                            repository={file.githubRepository}
                            linked={file.downloadable}
                          />
                        ) : null}
                        {file.sha256 ? (
                          <p className="text-xs text-muted">
                            {t('apps.sha256')}:{' '}
                            <code className="break-all font-mono text-fg" data-testid="sha256">
                              {file.sha256}
                            </code>
                          </p>
                        ) : null}
                      </div>
                      {file.downloadable ? (
                        <DownloadButton
                          fileId={file.id}
                          fileName={file.fileName}
                          fromGithub={file.githubRepository !== null}
                        />
                      ) : (
                        <p className="text-xs text-danger">{t('apps.suspended')}</p>
                      )}
                    </li>
                  ))}
                </ul>
                {hasUploads ? <p className="text-xs text-muted">{t('apps.sha256Hint')}</p> : null}
              </>
            ) : (
              <p className="text-sm text-muted">{t('apps.noPublished')}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-lg font-semibold">{t('apps.description')}</h2>
          </CardHeader>
          <CardContent>
            {app.description.trim() ? (
              <Markdown>{app.description}</Markdown>
            ) : (
              <p className="text-sm text-muted">{t('apps.noDescription')}</p>
            )}
          </CardContent>
        </Card>

        {published.length > 0 ? (
          <Card>
            <CardHeader>
              <h2 className="text-lg font-semibold">{t('apps.versions')}</h2>
            </CardHeader>
            <CardContent>
              <ol className="flex flex-col gap-3">
                {published.map((version) => (
                  <li key={version.id} className="flex flex-col gap-1">
                    <p className="text-sm">
                      <span className="font-medium">{version.version}</span>
                      {version.publishedAt ? (
                        <span className="text-muted">
                          {' · '}
                          {formatDate(version.publishedAt)}
                        </span>
                      ) : null}
                    </p>
                    <p className="whitespace-pre-wrap text-sm text-fg/90">
                      {version.changelog.trim() || t('apps.noChangelog')}
                    </p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        ) : null}
      </article>
    </AppShell>
  );
}
