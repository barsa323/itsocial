'use client';

import {
  POST_BODY_MAX,
  POST_TITLE_MAX,
  POST_TITLE_MIN,
  POST_TYPES,
  type PostDetail,
  type PostType,
  TAGS_PER_POST_MAX,
} from '@itp/types';
import { Button, cn, Field, Input, Textarea } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from './form-message';
import {
  ImagePicker,
  imagesFromPost,
  isUploading,
  type PickedImage,
  usableImages,
} from './image-picker';
import { Markdown } from './markdown';
import { postHref } from './post-card';
import { RequireSession } from './require-session';
import { useErrorMessage } from './use-error-message';

function parseTags(value: string): string[] {
  return value
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, TAGS_PER_POST_MAX);
}

interface EditorProps {
  /** Present when editing; the type of an existing post cannot change. */
  post?: PostDetail;
  initialType?: PostType;
}

function Editor({ post, initialType }: EditorProps) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const router = useRouter();
  const [type, setType] = useState<PostType>(post?.type ?? initialType ?? 'blog');
  const [body, setBody] = useState(post?.body ?? '');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [images, setImages] = useState<PickedImage[]>(() => imagesFromPost(post?.images));
  const uploading = isUploading(images);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      title: String(data.get('title')).trim(),
      body,
      tags: parseTags(String(data.get('tags'))),
      // Editing always sends the list: it replaces the post's pictures, so removing one works.
      ...(post || images.length > 0 ? { images: usableImages(images) } : {}),
    };
    setBusy(true);
    setError(null);
    try {
      const saved = post
        ? await apiFetch<PostDetail>(`/posts/${post.id}`, { method: 'PATCH', body: payload })
        : await apiFetch<PostDetail>('/posts', { method: 'POST', body: { ...payload, type } });
      router.push(postHref(saved));
      router.refresh();
    } catch (err) {
      setError(toMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
      {post ? null : (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">{t('post.type')}</legend>
          <div className="flex flex-wrap gap-2">
            {POST_TYPES.map((option) => (
              <label
                key={option}
                className={cn(
                  'cursor-pointer rounded-md border px-3 py-1.5 text-sm',
                  type === option ? 'border-accent text-fg' : 'border-border text-muted',
                )}
              >
                <input
                  type="radio"
                  name="type"
                  value={option}
                  checked={type === option}
                  onChange={() => setType(option)}
                  className="sr-only"
                />
                {t(`postTypes.${option}`)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <Field label={t('post.title')} htmlFor="title">
        <Input
          id="title"
          name="title"
          required
          minLength={POST_TITLE_MIN}
          maxLength={POST_TITLE_MAX}
          defaultValue={post?.title}
        />
      </Field>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="body" className="text-sm font-medium">
            {t('post.body')}
          </label>
          <div role="tablist" className="flex gap-1 text-xs">
            <button
              type="button"
              role="tab"
              aria-selected={!preview}
              onClick={() => setPreview(false)}
              className={cn('rounded px-2 py-1', !preview ? 'bg-border text-fg' : 'text-muted')}
            >
              {t('post.write')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={preview}
              onClick={() => setPreview(true)}
              className={cn('rounded px-2 py-1', preview ? 'bg-border text-fg' : 'text-muted')}
            >
              {t('post.preview')}
            </button>
          </div>
        </div>
        {preview ? (
          <div data-testid="preview" className="min-h-48 rounded-md border border-border p-3">
            {body.trim() ? (
              <Markdown>{body}</Markdown>
            ) : (
              <p className="text-sm text-muted">{t('post.previewEmpty')}</p>
            )}
          </div>
        ) : (
          <Textarea
            id="body"
            name="body"
            required
            maxLength={POST_BODY_MAX}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            aria-describedby="body-hint"
            className="min-h-64 font-mono"
          />
        )}
        <p id="body-hint" className="text-xs text-muted">
          {t('post.bodyHint')}
        </p>
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">{t('post.images.add')}</legend>
        <ImagePicker images={images} setImages={setImages} />
      </fieldset>
      <Field label={t('post.tags')} htmlFor="tags" hint={t('post.tagsHint')}>
        <Input
          id="tags"
          name="tags"
          aria-describedby="tags-hint"
          autoCapitalize="none"
          defaultValue={post?.tags.map((x) => x.name).join(', ')}
        />
      </Field>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      {uploading ? <p className="text-xs text-muted">{t('post.images.waitUpload')}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || uploading || body.trim() === ''}>
          {post ? t('post.save') : t('post.publish')}
        </Button>
        <Button variant="ghost" onClick={() => router.back()}>
          {t('post.cancel')}
        </Button>
      </div>
    </form>
  );
}

export function PostEditor(props: EditorProps) {
  const t = useTranslations('post');
  return (
    <RequireSession>
      {(user) =>
        user.emailVerified ? (
          <Editor {...props} />
        ) : (
          <FormMessage kind="error">{t('verifyToWrite')}</FormMessage>
        )
      }
    </RequireSession>
  );
}
