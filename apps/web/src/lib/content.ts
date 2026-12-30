import 'server-only';
import type {
  AnswerView,
  AppCategory,
  AppDetail,
  AppSort,
  AppSummary,
  FeedTab,
  Page,
  PostDetail,
  PostSummary,
  PostType,
  SearchResults,
  SearchType,
  TagView,
} from '@itp/types';
import { AUTH_COOKIES } from '@itp/types';
import { cookies } from 'next/headers';
import { forwardedFor } from './forwarded';
import { getApiUrl } from './server-env';

export type Loaded<T> = { status: 'ok'; data: T } | { status: 'not_found' } | { status: 'error' };

/**
 * Server-side read from the API, as the signed-in viewer when there is one (so "liked" and
 * "is author" are right). Network problems come back as { status: 'error' }, never thrown.
 */
async function load<T>(path: string): Promise<Loaded<T>> {
  const access = (await cookies()).get(AUTH_COOKIES.access)?.value;
  const visitor = await forwardedFor();
  try {
    const res = await fetch(`${getApiUrl()}/api/v1${path}`, {
      headers: access ? { ...visitor, Authorization: `Bearer ${access}` } : visitor,
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 404) return { status: 'not_found' };
    // An expired access token: read as a visitor; the browser refreshes the session itself.
    if (res.status === 401 && access) {
      const retry = await fetch(`${getApiUrl()}/api/v1${path}`, {
        headers: visitor,
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      if (retry.ok) return { status: 'ok', data: (await retry.json()) as T };
      return { status: retry.status === 404 ? 'not_found' : 'error' };
    }
    if (!res.ok) return { status: 'error' };
    return { status: 'ok', data: (await res.json()) as T };
  } catch {
    return { status: 'error' };
  }
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== false && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export interface PostQuery {
  type?: PostType;
  tag?: string;
  author?: string;
  unanswered?: boolean;
}

export const loadFeed = (tab: FeedTab) => load<Page<PostSummary>>(`/feed${query({ tab })}`);
export const loadPosts = (q: PostQuery) => load<Page<PostSummary>>(`/posts${query({ ...q })}`);
export const loadPost = (id: string) => load<PostDetail>(`/posts/${encodeURIComponent(id)}`);
export const loadAnswers = (id: string) =>
  load<Page<AnswerView>>(`/posts/${encodeURIComponent(id)}/answers`);
export const loadTag = (name: string) => load<TagView>(`/tags/${encodeURIComponent(name)}`);
export const loadPopularTags = () => load<TagView[]>('/tags');

export interface AppQuery {
  category?: AppCategory;
  q?: string;
  sort?: AppSort;
}

export const loadApps = (q: AppQuery) => load<Page<AppSummary>>(`/apps${query({ ...q })}`);
export const loadApp = (slug: string) => load<AppDetail>(`/apps/${encodeURIComponent(slug)}`);

export const loadSearch = (q: string, type: SearchType) =>
  load<SearchResults>(`/search${query({ q, type })}`);

/** Builds an API list path with filters, for "load more" in the browser. */
export function listPath(base: string, params: Record<string, string | undefined>): string {
  return `${base}${query(params)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids in URLs are UUIDs; anything else is a 404 without asking the API. */
export const isUuid = (value: string) => UUID.test(value);
