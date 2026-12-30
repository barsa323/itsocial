import { Badge } from '@itp/ui';
import { useTranslations } from 'next-intl';

/**
 * Shown beside every GitHub link: which project it comes from and that this site did not scan it.
 * linked: false while downloads are suspended, so the page does not lead to the project either.
 */
export function GithubNotice({ repository, linked }: { repository: string; linked: boolean }) {
  const t = useTranslations();
  return (
    <div className="flex flex-col gap-1 text-xs text-muted" data-testid="github-notice">
      <p className="flex flex-wrap items-center gap-2">
        <Badge className="border-danger/60 text-danger">{t('badges.notScanned')}</Badge>
        <span className="break-all">
          {t('apps.githubFrom')}:{' '}
          {linked ? (
            <a
              href={`https://github.com/${repository}`}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="text-fg hover:underline"
            >
              {repository}
            </a>
          ) : (
            repository
          )}
        </span>
      </p>
      <p>{t('apps.githubWarning')}</p>
    </div>
  );
}
