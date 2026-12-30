'use client';

import type { DownloadLink } from '@itp/types';
import { Button, buttonVariants } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from '../form-message';
import { useSession } from '../session-provider';
import { useErrorMessage } from '../use-error-message';

/**
 * Asks the API for a 5-minute link and opens it. The link answers with
 * "Content-Disposition: attachment", so the browser saves the file and never shows it inline.
 * For a GitHub link the API answers with the GitHub page, and the button says so.
 */
export function DownloadButton({
  fileId,
  fileName,
  fromGithub,
}: {
  fileId: string;
  fileName: string;
  fromGithub: boolean;
}) {
  const t = useTranslations('apps');
  const toMessage = useErrorMessage();
  const { status, user } = useSession();
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = t(fromGithub ? 'githubDownload' : 'download');

  if (status === 'loading') return null;
  if (!user) {
    return (
      <Link
        href={`/login?next=${encodeURIComponent(pathname)}`}
        className={buttonVariants({ variant: 'secondary', size: 'sm' })}
      >
        {t('loginToDownload')}
      </Link>
    );
  }
  if (!user.emailVerified) return <p className="text-xs text-muted">{t('verifyToDownload')}</p>;

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const link = await apiFetch<DownloadLink>(`/files/${fileId}/download-url`, {
        method: 'POST',
      });
      window.location.assign(link.url);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        size="sm"
        onClick={() => void download()}
        disabled={busy}
        aria-label={`${text}: ${fileName}`}
      >
        {busy ? t('preparing') : text}
      </Button>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
    </div>
  );
}
