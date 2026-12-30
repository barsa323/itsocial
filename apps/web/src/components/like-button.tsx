'use client';

import type { ReactionState } from '@itp/types';
import { cn } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { useSession } from './session-provider';
import { useErrorMessage } from './use-error-message';

/** Like toggle for posts, answers and comments. Hidden on your own content (the API refuses it). */
export function LikeButton({
  segment,
  id,
  authorId,
  count,
  liked,
}: {
  segment: 'posts' | 'answers' | 'comments';
  id: string;
  authorId: string;
  count: number;
  liked?: boolean;
}) {
  const t = useTranslations('post');
  const toMessage = useErrorMessage();
  const { user } = useSession();
  const [state, setState] = useState<ReactionState>({ liked: liked ?? false, likeCount: count });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canReact = user !== null && user.emailVerified && user.id !== authorId;

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      setState(
        await apiFetch<ReactionState>(`/${segment}/${id}/reactions/like`, {
          method: state.liked ? 'DELETE' : 'PUT',
        }),
      );
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={!canReact || busy}
        aria-pressed={state.liked}
        title={user ? undefined : t('loginToLike')}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs transition-colors',
          state.liked ? 'border-accent text-accent' : 'text-muted',
          canReact ? 'hover:border-accent hover:text-fg' : 'cursor-default opacity-80',
        )}
      >
        <span aria-hidden="true">▲</span>
        {t('likes', { count: state.likeCount })}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
