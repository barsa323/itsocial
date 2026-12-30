import { Badge, Card, CardContent, CardHeader } from '@itp/ui';
import type { Metadata } from 'next';
import { formatDate } from '@itp/i18n';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppShell } from '@/components/app-shell';
import { LoadFailed } from '@/components/load-failed';
import { PostList } from '@/components/post-list';
import { loadPosts } from '@/lib/content';
import { fetchPublicProfile } from '@/lib/session';
import { ReportButton } from '@/components/report-button';
import { FollowButton } from './follow-button';

interface Props {
  params: Promise<{ username: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { username } = await params;
  const result = await fetchPublicProfile(username);
  if (result.status !== 'ok') return { title: (await getTranslations('profile'))('notFoundTitle') };
  return { title: `${result.profile.displayName} (@${result.profile.username})` };
}

/** Public profile. Everything shown here is plain text: React escapes it, no HTML is rendered. */
export default async function ProfilePage({ params }: Props) {
  const { username } = await params;
  const result = await fetchPublicProfile(username);
  if (result.status === 'not_found') notFound();
  if (result.status === 'error') throw new Error('Profile could not be loaded');
  const { profile } = result;
  const t = await getTranslations();
  const posts = await loadPosts({ author: profile.username });

  return (
    <AppShell activePath={`/u/${profile.username}`}>
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="truncate text-2xl font-semibold tracking-tight">
              {profile.displayName}
            </h1>
            <p className="text-sm text-muted">@{profile.username}</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {profile.verifiedDeveloper ? (
                <Badge className="border-accent text-accent">{t('badges.verifiedDeveloper')}</Badge>
              ) : profile.developer ? (
                <Badge>{t('badges.developer')}</Badge>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <FollowButton targetId={profile.id} username={profile.username} />
            <ReportButton targetType="user" targetId={profile.id} ownerId={profile.id} />
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="whitespace-pre-line text-fg">{profile.bio || t('profile.noBio')}</p>
          {profile.skills.length > 0 ? (
            <section aria-label={t('profile.skills')} className="flex flex-wrap gap-2">
              {profile.skills.map((skill) => (
                <Badge key={skill}>{skill}</Badge>
              ))}
            </section>
          ) : null}
          <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <div className="flex gap-1">
              <dt className="text-muted">{t('profile.followers')}:</dt>
              <dd data-testid="follower-count">{profile.followerCount}</dd>
            </div>
            <div className="flex gap-1">
              <dt className="text-muted">{t('profile.following')}:</dt>
              <dd>{profile.followingCount}</dd>
            </div>
            <div className="text-muted">
              {t('profile.joined', {
                date: formatDate(profile.joinedAt),
              })}
            </div>
          </dl>
          {profile.githubUrl ? (
            <a
              href={profile.githubUrl}
              rel="nofollow noopener noreferrer"
              target="_blank"
              className="text-sm text-accent hover:underline"
            >
              {t('profile.githubLink')}
            </a>
          ) : null}
        </CardContent>
      </Card>
      <section aria-labelledby="posts-heading" className="mt-6">
        <h2 id="posts-heading" className="mb-3 text-lg font-semibold">
          {t('profile.posts')}
        </h2>
        {posts.status === 'ok' ? (
          <PostList
            initial={posts.data}
            path={`/posts?author=${profile.username}`}
            empty={t('profile.noPosts')}
          />
        ) : (
          <LoadFailed />
        )}
      </section>
    </AppShell>
  );
}
