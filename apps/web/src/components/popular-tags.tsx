import { Card, CardContent, CardHeader, CardTitle } from '@itp/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { loadPopularTags } from '@/lib/content';

/** The most used tags with their real post counts. Nothing is shown when there are none. */
export async function PopularTags() {
  const result = await loadPopularTags();
  if (result.status !== 'ok' || result.data.length === 0) return null;
  const t = await getTranslations();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('post.tags')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2">
          {result.data.map((tag) => (
            <li key={tag.id} className="flex items-center justify-between gap-2">
              <Link
                href={`/tags/${encodeURIComponent(tag.name)}`}
                className="text-fg hover:underline"
              >
                #{tag.name}
              </Link>
              <span className="text-xs">{t('tags.postCount', { count: tag.postCount })}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
