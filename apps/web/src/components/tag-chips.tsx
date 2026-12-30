import type { TagSummary } from '@itp/types';
import Link from 'next/link';

export function TagChips({ tags }: { tags: TagSummary[] }) {
  if (tags.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {tags.map((tag) => (
        <li key={tag.id}>
          <Link
            href={`/tags/${encodeURIComponent(tag.name)}`}
            className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted hover:border-accent hover:text-fg"
          >
            #{tag.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}
