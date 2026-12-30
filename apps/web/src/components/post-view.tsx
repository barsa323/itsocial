import type { PostDetail } from '@itp/types';
import { Badge, Card } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { AuthorLine } from './author-line';
import { Comments } from './comments';
import { LikeButton } from './like-button';
import { Markdown } from './markdown';
import { PostImages } from './post-images';
import { PostActions } from './post-actions';
import { ReportButton } from './report-button';
import { TagChips } from './tag-chips';

/** A whole post: heading, author, Markdown body (sanitised), tags, likes and comments. */
export function PostView({ post }: { post: PostDetail }) {
  const t = useTranslations();
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Badge>{t(`postTypes.${post.type}`)}</Badge>
          {post.type === 'question' && post.hasAcceptedAnswer ? (
            <Badge className="border-accent text-accent">{t('questions.acceptedBadge')}</Badge>
          ) : null}
        </div>
        {post.viewerIsAuthor ? <PostActions id={post.id} /> : null}
      </div>
      <h1 className="text-2xl font-semibold leading-tight tracking-tight">{post.title}</h1>
      <AuthorLine author={post.author} createdAt={post.createdAt} editedAt={post.editedAt} />
      <Markdown>{post.body}</Markdown>
      <PostImages images={post.images} />
      {post.viewerIsAuthor && post.images.some((image) => image.status === 'scanning') ? (
        <p className="text-xs text-muted">{t('post.images.pendingNote')}</p>
      ) : null}
      <TagChips tags={post.tags} />
      <div className="flex flex-wrap items-center gap-3">
        <LikeButton
          segment="posts"
          id={post.id}
          authorId={post.author.id}
          count={post.likeCount}
          liked={post.viewerLiked}
        />
        <ReportButton targetType="post" targetId={post.id} ownerId={post.author.id} />
      </div>
      <Comments segment="posts" id={post.id} count={post.commentCount} />
    </Card>
  );
}
