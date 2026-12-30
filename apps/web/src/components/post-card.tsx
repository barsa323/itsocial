import type { PostSummary } from '@itp/types';
import { Badge, Card } from '@itp/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { AuthorLine } from './author-line';
import { PostImages } from './post-images';
import { TagChips } from './tag-chips';

export function postHref(post: { id: string; type: string }): string {
  return post.type === 'question' ? `/questions/${post.id}` : `/posts/${post.id}`;
}

/** One post in a list. The excerpt is plain text made by the API; React escapes it. */
export function PostCard({ post }: { post: PostSummary }) {
  const t = useTranslations();
  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="post-card">
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{t(`postTypes.${post.type}`)}</Badge>
        {post.type === 'question' && post.hasAcceptedAnswer ? (
          <Badge className="border-accent text-accent">{t('questions.acceptedBadge')}</Badge>
        ) : null}
      </div>
      <h2 className="text-lg font-semibold leading-snug tracking-tight">
        <Link href={postHref(post)} className="hover:underline">
          {post.title}
        </Link>
      </h2>
      <AuthorLine author={post.author} createdAt={post.createdAt} editedAt={post.editedAt} />
      {post.excerpt ? <p className="line-clamp-3 text-sm text-fg/90">{post.excerpt}</p> : null}
      <PostImages images={post.images} />
      <TagChips tags={post.tags} />
      <p className="flex flex-wrap gap-4 text-xs text-muted">
        {post.type === 'question' ? (
          <span>{t('questions.answers', { count: post.answerCount })}</span>
        ) : null}
        <span>{t('post.comments', { count: post.commentCount })}</span>
        <span>{t('post.likes', { count: post.likeCount })}</span>
      </p>
    </Card>
  );
}
