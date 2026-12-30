'use client';

import { ANSWER_BODY_MAX, type AnswerView, type Page } from '@itp/types';
import { Badge, Button, Card, Textarea } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { AuthorLine } from '@/components/author-line';
import { Comments } from '@/components/comments';
import { FormMessage } from '@/components/form-message';
import { LikeButton } from '@/components/like-button';
import { ReportButton } from '@/components/report-button';
import { Markdown } from '@/components/markdown';
import { useSession } from '@/components/session-provider';
import { useErrorMessage } from '@/components/use-error-message';
import { apiFetch } from '@/lib/api-client';

/**
 * Answers to one question. The accept button is shown only to the person who asked; the API
 * refuses anyone else (NOT_QUESTION_OWNER) whatever the page shows.
 */
export function Answers({
  questionId,
  isQuestionAuthor,
  initial,
}: {
  questionId: string;
  isQuestionAuthor: boolean;
  initial: Page<AnswerView>;
}) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const router = useRouter();
  const { user } = useSession();
  const [answers, setAnswers] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const more = () =>
    run(async () => {
      if (!cursor) return;
      const page = await apiFetch<Page<AnswerView>>(
        `/posts/${questionId}/answers?cursor=${encodeURIComponent(cursor)}`,
      );
      setAnswers((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    });

  const accept = (id: string, accepted: boolean) =>
    run(async () => {
      await apiFetch(`/answers/${id}/accept`, { method: accepted ? 'DELETE' : 'POST' });
      setAnswers((current) =>
        current.map((a) => ({ ...a, isAccepted: accepted ? false : a.id === id })),
      );
      router.refresh();
    });

  const remove = (id: string) =>
    run(async () => {
      if (!window.confirm(t('post.deleteConfirm'))) return;
      await apiFetch(`/answers/${id}`, { method: 'DELETE' });
      setAnswers((current) => current.filter((a) => a.id !== id));
      router.refresh();
    });

  function save(id: string, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = String(new FormData(event.currentTarget).get('body'));
    void run(async () => {
      const updated = await apiFetch<AnswerView>(`/answers/${id}`, {
        method: 'PATCH',
        body: { body },
      });
      setAnswers((current) => current.map((a) => (a.id === id ? updated : a)));
      setEditing(null);
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = String(new FormData(form).get('body'));
    void run(async () => {
      const created = await apiFetch<AnswerView>(`/posts/${questionId}/answers`, {
        method: 'POST',
        body: { body },
      });
      setAnswers((current) => [...current, created]);
      form.reset();
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {answers.length === 0 ? (
        <p className="text-sm text-muted">{t('questions.noAnswers')}</p>
      ) : null}
      {answers.map((answer) => (
        <Card
          key={answer.id}
          data-testid="answer"
          className={
            answer.isAccepted ? 'flex flex-col gap-3 border-accent p-4' : 'flex flex-col gap-3 p-4'
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <AuthorLine
              author={answer.author}
              createdAt={answer.createdAt}
              editedAt={answer.editedAt}
            />
            {answer.isAccepted ? (
              <Badge className="border-accent text-accent">✓ {t('questions.accepted')}</Badge>
            ) : null}
          </div>
          {editing === answer.id ? (
            <form onSubmit={(e) => save(answer.id, e)} className="flex flex-col gap-2">
              <Textarea
                name="body"
                required
                maxLength={ANSWER_BODY_MAX}
                defaultValue={answer.body}
                aria-label={t('questions.yourAnswer')}
                className="min-h-40 font-mono"
              />
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={busy}>
                  {t('post.save')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>
                  {t('post.cancel')}
                </Button>
              </div>
            </form>
          ) : (
            <Markdown>{answer.body}</Markdown>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <LikeButton
              segment="answers"
              id={answer.id}
              authorId={answer.author.id}
              count={answer.likeCount}
              liked={answer.viewerLiked}
            />
            <ReportButton targetType="answer" targetId={answer.id} ownerId={answer.author.id} />
            {isQuestionAuthor ? (
              <Button
                size="sm"
                variant={answer.isAccepted ? 'ghost' : 'secondary'}
                disabled={busy}
                onClick={() => void accept(answer.id, answer.isAccepted)}
              >
                {answer.isAccepted ? t('questions.unaccept') : t('questions.accept')}
              </Button>
            ) : null}
            {answer.viewerIsAuthor && editing !== answer.id ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => setEditing(answer.id)}>
                  {t('post.edit')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void remove(answer.id)}>
                  {t('post.delete')}
                </Button>
              </>
            ) : null}
          </div>
          <Comments segment="answers" id={answer.id} count={answer.commentCount} />
        </Card>
      ))}
      {cursor ? (
        <Button
          variant="secondary"
          onClick={() => void more()}
          disabled={busy}
          className="self-center"
        >
          {t('feed.loadMore')}
        </Button>
      ) : null}
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}

      {user?.emailVerified ? (
        <form onSubmit={submit} className="mt-2 flex flex-col gap-2">
          <label htmlFor="answer-body" className="text-sm font-medium">
            {t('questions.yourAnswer')}
          </label>
          <Textarea
            id="answer-body"
            name="body"
            required
            maxLength={ANSWER_BODY_MAX}
            className="min-h-40 font-mono"
            aria-describedby="answer-hint"
          />
          <p id="answer-hint" className="text-xs text-muted">
            {t('post.bodyHint')}
          </p>
          <Button type="submit" disabled={busy} className="self-start">
            {t('questions.submitAnswer')}
          </Button>
        </form>
      ) : user ? (
        <p className="text-sm text-muted">{t('questions.verifyToAnswer')}</p>
      ) : (
        <Link
          href={`/login?next=${encodeURIComponent(`/questions/${questionId}`)}`}
          className="text-sm text-accent hover:underline"
        >
          {t('questions.loginToAnswer')}
        </Link>
      )}
    </div>
  );
}
