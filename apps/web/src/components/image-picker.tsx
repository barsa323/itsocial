'use client';

import {
  IMAGE_ALT_MAX,
  IMAGE_MAX_BYTES,
  IMAGE_TYPES,
  IMAGES_PER_POST_MAX,
  type ImageStatus,
  type ImageUploadTarget,
  type ImageView,
} from '@itp/types';
import { buttonVariants, cn, Input } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { type ChangeEvent, type Dispatch, type SetStateAction, useEffect, useRef } from 'react';
import { ApiRequestError, apiFetch } from '@/lib/api-client';
import { useErrorMessage } from './use-error-message';

/** One picture in the editor: already in the post, or picked now and on its way. */
export interface PickedImage {
  /** Stable React key, also before the server has given an id. */
  key: string;
  id: string | null;
  status: ImageStatus;
  alt: string;
  /** A blob: preview of a picked file, or the signed link of a stored one. */
  preview: string | null;
  /** True for pictures picked in this editor and not in the post yet: removing deletes them. */
  fresh: boolean;
  error: string | null;
}

const ACCEPT = Object.keys(IMAGE_TYPES).join(',');
const POLL_MS = 2_000;
const POLL_TRIES = 45;

export function imagesFromPost(images: ImageView[] = []): PickedImage[] {
  return images.map((image) => ({
    key: image.id,
    id: image.id,
    status: image.status,
    alt: image.alt,
    preview: image.url,
    fresh: false,
    error: null,
  }));
}

/** Pictures that may go into the post; refused or failed ones are left out. */
export function usableImages(images: PickedImage[]): { id: string; alt: string }[] {
  return images
    .filter((i) => i.id && (i.status === 'scanning' || i.status === 'ready') && !i.error)
    .map((i) => ({ id: i.id!, alt: i.alt.trim() }));
}

export const isUploading = (images: PickedImage[]) =>
  images.some((i) => i.status === 'uploading' && !i.error);

const isLimitNote = (item: PickedImage) => item.key.startsWith('limit-');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Picks up to four pictures for a post (DECISIONS.md, Z1). Each goes straight from the browser to
 * the private quarantine store through a signed link; the server then scans it, removes its
 * metadata and resizes it. The editor follows the scan so the author sees "ready" or "refused".
 */
export function ImagePicker({
  images,
  setImages,
}: {
  images: PickedImage[];
  setImages: Dispatch<SetStateAction<PickedImage[]>>;
}) {
  const t = useTranslations('post.images');
  const te = useTranslations('errors');
  const toMessage = useErrorMessage();
  const alive = useRef(true);
  const blobs = useRef(new Set<string>());
  /** One per picked file on its way, so that removing the picture stops its upload. */
  const uploads = useRef(new Map<string, AbortController>());
  /** Pictures of the edited post still being scanned when the editor opened. */
  const unscanned = useRef(images.filter((i) => !i.fresh && i.id && i.status === 'scanning'));

  // Refused and failed pictures do not go into the post, so they take no place.
  const taken = images.filter(
    (i) => !i.error && i.status !== 'rejected' && i.status !== 'failed',
  ).length;
  const full = taken >= IMAGES_PER_POST_MAX;

  const patch = (key: string, change: Partial<PickedImage>) =>
    setImages((list) => list.map((i) => (i.key === key ? { ...i, ...change } : i)));

  async function follow(key: string, id: string) {
    for (let n = 0; n < POLL_TRIES && alive.current; n += 1) {
      await sleep(POLL_MS);
      try {
        const view = await apiFetch<ImageView>(`/images/${id}`);
        if (view.status !== 'scanning') {
          patch(key, { status: view.status });
          return;
        }
      } catch {
        return; // Removed meanwhile, or offline: the post page shows the outcome later.
      }
    }
  }

  useEffect(() => {
    alive.current = true;
    const urls = blobs.current;
    for (const item of unscanned.current) void follow(item.key, item.id!);
    unscanned.current = [];
    return () => {
      alive.current = false;
      for (const url of urls) URL.revokeObjectURL(url);
    };
    // Once, when the editor opens: follow() only uses refs and the state setter.
  }, []);

  function discard(id: string) {
    void apiFetch(`/images/${id}`, { method: 'DELETE' }).catch(() => undefined);
  }

  async function upload(key: string, file: File) {
    const controller = new AbortController();
    uploads.current.set(key, controller);
    const { signal } = controller;
    try {
      const target = await apiFetch<ImageUploadTarget>('/images/upload-url', {
        method: 'POST',
        body: { contentType: file.type, size: file.size },
      });
      // Removed before the server gave an id: remove() could not delete it.
      if (signal.aborted) return discard(target.image.id);
      patch(key, { id: target.image.id });
      const put = await fetch(target.uploadUrl, {
        method: target.method,
        headers: target.headers,
        body: file,
        signal,
      });
      if (!put.ok) throw new ApiRequestError(put.status, 'IMAGE_NOT_USABLE');
      const view = await apiFetch<ImageView>(`/images/${target.image.id}/complete`, {
        method: 'POST',
        body: {},
      });
      patch(key, { status: view.status });
      if (view.status === 'scanning') void follow(key, view.id);
    } catch (error) {
      if (!signal.aborted) patch(key, { status: 'failed', error: toMessage(error) });
    } finally {
      uploads.current.delete(key);
    }
  }

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    const room = IMAGES_PER_POST_MAX - taken;
    const added: PickedImage[] = [];
    for (const [n, file] of files.entries()) {
      // Past the limit nothing is added; one note after the tiles says why.
      if (n >= room) break;
      const key = `new-${Date.now()}-${n}`;
      const error = !(file.type in IMAGE_TYPES)
        ? te('IMAGE_TYPE_NOT_ALLOWED')
        : file.size > IMAGE_MAX_BYTES
          ? te('IMAGE_TOO_LARGE')
          : null;
      const preview = error ? null : URL.createObjectURL(file);
      if (preview) blobs.current.add(preview);
      added.push({ key, id: null, status: 'uploading', alt: '', preview, fresh: true, error });
      if (!error) void upload(key, file);
    }
    if (files.length > room) {
      added.push({
        key: `limit-${Date.now()}`,
        id: null,
        status: 'failed',
        alt: '',
        preview: null,
        fresh: true,
        error: t('tooMany'),
      });
    }
    // An earlier note about the limit is out of date now.
    setImages((list) => [...list.filter((i) => !isLimitNote(i)), ...added]);
  }

  function remove(item: PickedImage) {
    uploads.current.get(item.key)?.abort();
    setImages((list) => list.filter((i) => i.key !== item.key));
    if (item.preview?.startsWith('blob:')) {
      URL.revokeObjectURL(item.preview);
      blobs.current.delete(item.preview);
    }
    // A picture never put in a post is deleted; one already in the post stays stored (K7).
    if (item.fresh && item.id) discard(item.id);
  }

  return (
    <div className="flex flex-col gap-2" data-testid="image-picker">
      <div className="flex flex-wrap items-center gap-3">
        <label
          className={cn(
            buttonVariants({ variant: 'secondary', size: 'sm' }),
            full ? 'pointer-events-none opacity-50' : 'cursor-pointer',
          )}
        >
          <input
            type="file"
            accept={ACCEPT}
            multiple
            disabled={full}
            onChange={onPick}
            className="sr-only"
            data-testid="image-input"
          />
          {t('add')}
        </label>
        <span className="text-xs text-muted">
          {t('count', { count: taken })} / {IMAGES_PER_POST_MAX}
        </span>
      </div>
      <p className="text-xs text-muted">{t('hint')}</p>
      {images.length > 0 ? (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {images.map((item) => (
            <li
              key={item.key}
              data-testid="picked-image"
              data-status={item.error ? 'error' : item.status}
              className="flex gap-3 rounded-md border border-border p-2"
            >
              <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded bg-border/40">
                {item.preview ? (
                  <img src={item.preview} alt="" className="h-full w-full object-cover" />
                ) : null}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <p
                  className={cn(
                    'text-xs',
                    item.error || item.status === 'rejected' || item.status === 'failed'
                      ? 'text-danger'
                      : item.status === 'ready'
                        ? 'text-accent'
                        : 'text-muted',
                  )}
                  aria-live="polite"
                >
                  {item.error ?? t(item.status)}
                </p>
                {item.error ? null : (
                  <Input
                    aria-label={t('alt')}
                    placeholder={t('altPlaceholder')}
                    maxLength={IMAGE_ALT_MAX}
                    value={item.alt}
                    onChange={(e) => patch(item.key, { alt: e.target.value })}
                    className="h-8 text-xs"
                  />
                )}
                <button
                  type="button"
                  onClick={() => remove(item)}
                  className="self-start text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
                >
                  {t('remove')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
