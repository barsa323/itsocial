'use client';

import { buttonVariants } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { useErrorMessage } from './use-error-message';

/** Edit and delete, shown to the author only. The API checks ownership again. */
export function PostActions({ id }: { id: string }) {
  const t = useTranslations('post');
  const toMessage = useErrorMessage();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!window.confirm(t('deleteConfirm'))) return;
    try {
      await apiFetch(`/posts/${id}`, { method: 'DELETE' });
      router.push('/');
      router.refresh();
    } catch (err) {
      setError(toMessage(err));
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Link
        href={`/posts/${id}/edit`}
        className={buttonVariants({ variant: 'secondary', size: 'sm' })}
      >
        {t('edit')}
      </Link>
      <button
        type="button"
        onClick={() => void remove()}
        className={buttonVariants({ variant: 'ghost', size: 'sm' })}
      >
        {t('delete')}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
