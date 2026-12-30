'use client';

import { Button } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useSession } from '@/components/session-provider';
import { useErrorMessage } from '@/components/use-error-message';
import { apiFetch } from '@/lib/api-client';

/** Following a tag adds its posts to the "Following" feed. */
export function FollowTagButton({ tagId }: { tagId: string }) {
  const t = useTranslations('tags');
  const toMessage = useErrorMessage();
  const { user } = useSession();
  const [following, setFollowing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    apiFetch<{ following: boolean }>(`/follows/tag/${tagId}`)
      .then((r) => setFollowing(r.following))
      .catch(() => setFollowing(false));
  }, [user, tagId]);

  if (!user?.emailVerified || following === null) return null;

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/follows/tag/${tagId}`, { method: following ? 'DELETE' : 'PUT' });
      setFollowing(!following);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        size="sm"
        variant={following ? 'secondary' : 'primary'}
        disabled={busy}
        onClick={() => void toggle()}
      >
        {following ? t('unfollow') : t('follow')}
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
