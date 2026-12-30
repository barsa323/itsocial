'use client';

import type { ImageView } from '@itp/types';
import { cn } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Grid layout for 1–4 pictures: one wide, two side by side, three with a tall first, or 2×2. */
function tileClass(count: number, index: number): string {
  if (count === 1) return '';
  if (count === 3 && index === 0) return 'row-span-2';
  return '';
}

/**
 * A post's pictures (DECISIONS.md, Z1). The API sends others only scanned, re-encoded images;
 * the author also sees, on the post's page, ones still being scanned or refused, as labelled
 * tiles. Clicking a picture opens it large in a dialog with previous/next.
 */
export function PostImages({ images, className }: { images: ImageView[]; className?: string }) {
  const t = useTranslations('post.images');
  const tc = useTranslations('common');
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const shown = images.filter((image) => image.url);

  const show = useCallback((index: number) => {
    setOpen(index);
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const step = useCallback(
    (by: number) => setOpen((i) => (i === null ? i : (i + by + shown.length) % shown.length)),
    [shown.length],
  );

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') step(1);
      if (event.key === 'ArrowLeft') step(-1);
    };
    const onClose = () => setOpen(null);
    element.addEventListener('keydown', onKey);
    element.addEventListener('close', onClose);
    return () => {
      element.removeEventListener('keydown', onKey);
      element.removeEventListener('close', onClose);
    };
  }, [step]);

  if (images.length === 0) return null;
  const count = images.length;
  const current = open === null ? null : shown[open];

  return (
    <>
      <div
        data-testid="post-images"
        className={cn(
          'grid gap-1 overflow-hidden rounded-lg border border-border',
          count === 1 ? 'grid-cols-1' : 'grid-cols-2',
          count > 1 && 'aspect-[16/10]',
          count === 2 && 'grid-rows-1',
          count >= 3 && 'grid-rows-2',
          className,
        )}
      >
        {images.map((image, index) => {
          const position = shown.indexOf(image);
          return (
            <div
              key={image.id}
              className={cn('relative min-h-0 bg-border/40', tileClass(count, index))}
            >
              {image.url ? (
                <button
                  type="button"
                  onClick={() => show(position)}
                  aria-label={image.alt || t('open')}
                  className="block h-full w-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                >
                  {/* A plain img: the signed link points at our file store and the worker has
                      already resized the picture, so next/image would only proxy it again. */}
                  <img
                    src={image.url}
                    alt={image.alt}
                    width={image.width ?? undefined}
                    height={image.height ?? undefined}
                    loading="lazy"
                    decoding="async"
                    className={cn(
                      'h-full w-full object-cover',
                      count === 1 && 'h-auto max-h-[32rem] object-contain',
                    )}
                  />
                </button>
              ) : (
                <div
                  data-testid="image-pending"
                  className={cn(
                    'flex h-full min-h-32 items-center justify-center p-3 text-center text-xs',
                    image.status === 'rejected' || image.status === 'failed'
                      ? 'text-danger'
                      : 'text-muted',
                  )}
                >
                  {t(image.status === 'uploading' ? 'scanning' : image.status)}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <dialog
        ref={dialog}
        aria-label={current?.alt || t('open')}
        onClick={(event) => {
          // A click on the backdrop (the dialog itself, not its content) closes it.
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
        className="m-auto max-h-[92vh] max-w-[92vw] bg-transparent p-0 backdrop:bg-black/85"
      >
        {current?.url ? (
          <div className="flex flex-col items-center gap-2">
            <img
              src={current.url}
              alt={current.alt}
              width={current.width ?? undefined}
              height={current.height ?? undefined}
              className="max-h-[82vh] w-auto max-w-[92vw] rounded object-contain"
            />
            <div className="flex items-center gap-3 text-sm text-white">
              {shown.length > 1 ? (
                <button
                  type="button"
                  onClick={() => step(-1)}
                  aria-label={t('previous')}
                  className="rounded px-3 py-1 hover:bg-white/15"
                >
                  ‹
                </button>
              ) : null}
              <span>
                {current.alt ? `${current.alt} · ` : ''}
                {t('position', { current: (open ?? 0) + 1, total: shown.length })}
              </span>
              {shown.length > 1 ? (
                <button
                  type="button"
                  onClick={() => step(1)}
                  aria-label={t('next')}
                  className="rounded px-3 py-1 hover:bg-white/15"
                >
                  ›
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => dialog.current?.close()}
                className="rounded px-3 py-1 hover:bg-white/15"
              >
                ✕<span className="sr-only">{tc('close')}</span>
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </>
  );
}
