'use client';

import { COMMENT_BODY_MAX, type CommentView, type Page } from '@itp/types';
import { Button, Textarea } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { AuthorLine } from './author-line';
import { FormMessage } from './form-message';
import { LikeButton } from './like-button';
import { ReportButton } from './report-button';
import { useSession } from './session-provider';
import { useErrorMessage } from './use-error-message';

/** Comments under a post or an answer. Plain text only: React shows it exactly as typed. */
export function Comments({
  segment,
  id,
  count,
}: {
  segment: 'posts' | 'answers';
  id: string;
  count: number;
}) {
  const t = useTranslations('comments');
  const toMessage = useErrorMessage();
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<CommentView[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(count);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load(next?: string) {
    setBusy(true);
    setError(null);
    try {
      const page = await apiFetch<Page<CommentView>>(
        `/${segment}/${id}/comments${next ? `?cursor=${encodeURIComponent(next)}` : ''}`,
      );
      setItems((current) => (next ? [...current, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setOpen(true);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = String(new FormData(form).get('body')).trim();
    if (!body) return;
    setBusy(true);
    setError(null);
    try {
      const created = await apiFetch<CommentView>(`/${segment}/${id}/comments`, {
        method: 'POST',
        body: { body },
      });
      setItems((current) => [...current, created]);
      setTotal((n) => n + 1);
      form.reset();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(commentId: string) {
    setError(null);
    try {
      await apiFetch(`/comments/${commentId}`, { method: 'DELETE' });
      setItems((current) => current.filter((c) => c.id !== commentId));
      setTotal((n) => Math.max(n - 1, 0));
    } catch (err) {
      setError(toMessage(err));
    }
  }

  if (!open) {
    return (
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void load()}
        disabled={busy}
        className="self-start"
      >
        {t('show', { count: total })}
      </Button>
    );
  }

  return (
    <section aria-label={t('title')} className="flex flex-col gap-3 border-t border-border pt-3">
      {items.length === 0 ? <p className="text-sm text-muted">{t('empty')}</p> : null}
      <ul className="flex flex-col gap-3">
        {items.map((c) => (
          <li key={c.id} className="flex flex-col gap-1" data-testid="comment">
            <AuthorLine author={c.author} createdAt={c.createdAt} />
            <p className="whitespace-pre-line text-sm">{c.body}</p>
            <div className="flex flex-wrap items-center gap-3">
              <LikeButton
                segment="comments"
                id={c.id}
                authorId={c.author.id}
                count={c.likeCount}
                liked={c.viewerLiked}
              />
              <ReportButton targetType="comment" targetId={c.id} ownerId={c.author.id} />
              {c.viewerIsAuthor ? (
                <button
                  type="button"
                  onClick={() => void remove(c.id)}
                  className="text-xs text-danger hover:underline"
                >
                  {t('delete')}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {cursor ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void load(cursor)}
          disabled={busy}
          className="self-start"
        >
          {t('show', { count: total - items.length })}
        </Button>
      ) : null}
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      {user?.emailVerified ? (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2">
          <Textarea
            name="body"
            required
            maxLength={COMMENT_BODY_MAX}
            placeholder={t('placeholder')}
            aria-label={t('placeholder')}
            className="min-h-16"
          />
          <Button type="submit" size="sm" disabled={busy} className="self-end">
            {t('submit')}
          </Button>
        </form>
      ) : (
        <p className="text-xs text-muted">{t('loginToComment')}</p>
      )}
    </section>
  );
}
