'use client';

import { Button, buttonVariants } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSession } from '@/components/session-provider';
import { useErrorMessage } from '@/components/use-error-message';
import { apiFetch } from '@/lib/api-client';

export function FollowButton({ targetId, username }: { targetId: string; username: string }) {
  const t = useTranslations('profile');
  const toMessage = useErrorMessage();
  const router = useRouter();
  const { user, status } = useSession();
  const [following, setFollowing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isSelf = user?.id === targetId;

  useEffect(() => {
    if (!user || isSelf) return;
    apiFetch<{ following: boolean }>(`/follows/user/${targetId}`)
      .then((r) => setFollowing(r.following))
      .catch(() => setFollowing(false));
  }, [user, isSelf, targetId]);

  if (status === 'loading') return null;
  if (!user) {
    return (
      <Link
        href={`/login?next=${encodeURIComponent(`/u/${username}`)}`}
        className={buttonVariants({ variant: 'secondary', size: 'sm' })}
      >
        {t('loginToFollow')}
      </Link>
    );
  }
  if (isSelf) {
    return (
      <Link href="/settings" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
        {t('edit')}
      </Link>
    );
  }
  if (following === null) return null;

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/follows/user/${targetId}`, { method: following ? 'DELETE' : 'PUT' });
      setFollowing(!following);
      router.refresh();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button
        size="sm"
        variant={following ? 'secondary' : 'primary'}
        disabled={busy}
        onClick={() => void toggle()}
      >
        {following ? t('unfollow') : t('follow')}
      </Button>
      {error ? (
        <p role="alert" className="max-w-56 text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
