import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { LoadFailed } from '@/components/load-failed';
import { PostView } from '@/components/post-view';
import { isUuid, loadAnswers, loadPost } from '@/lib/content';
import { Answers } from './answers';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return {};
  const result = await loadPost(id);
  return result.status === 'ok'
    ? { title: result.data.title, description: result.data.excerpt }
    : {};
}

export default async function QuestionPage({ params }: Props) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [post, answers] = await Promise.all([loadPost(id), loadAnswers(id)]);
  if (post.status === 'not_found') notFound();
  if (post.status === 'error') throw new Error('Question could not be loaded');
  if (post.data.type !== 'question') redirect(`/posts/${id}`);
  const t = await getTranslations('questions');

  return (
    <AppShell activePath="/questions">
      <div className="flex flex-col gap-6">
        <PostView post={post.data} />
        <section aria-labelledby="answers-heading" className="flex flex-col gap-3">
          <h2 id="answers-heading" className="text-lg font-semibold">
            {t('answers', { count: post.data.answerCount })}
          </h2>
          {answers.status === 'ok' ? (
            <Answers
              questionId={id}
              isQuestionAuthor={post.data.viewerIsAuthor}
              initial={answers.data}
            />
          ) : (
            <LoadFailed />
          )}
        </section>
      </div>
    </AppShell>
  );
}
