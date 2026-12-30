'use client';

import {
  APP_CATEGORIES,
  APP_DESCRIPTION_MAX,
  APP_NAME_MAX,
  APP_NAME_MIN,
  APP_SUMMARY_MAX,
  APP_SUMMARY_MIN,
  type AppDetail,
  type AppVersionView,
  CHANGELOG_MAX,
  FILE_PLATFORMS,
  type FilePlatform,
  GITHUB_URL_MAX,
  parseGithubLink,
  UNFINISHED_VERSION_STATUSES,
  type UploadTarget,
} from '@itp/types';
import {
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  Field,
  Input,
  Select,
  Textarea,
} from '@itp/ui';
import { formatDate } from '@itp/i18n';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiRequestError, apiFetch } from '@/lib/api-client';
import { formatBytes } from '@/lib/bytes';
import { FormMessage } from '../form-message';
import { RequireSession } from '../require-session';
import { useErrorMessage } from '../use-error-message';
import { FileStatusBadge, useScanResultText, VersionStatusBadge } from './status-badge';

export interface UploadLimits {
  maxBytes: number;
  types: string[];
}

/** PUT straight to storage with progress. The body must have the size the link was signed for. */
function putFile(target: UploadTarget, file: File, onProgress: (percent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(target.method, target.uploadUrl);
    for (const [name, value] of Object.entries(target.headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error()));
    xhr.onerror = () => reject(new Error());
    xhr.send(file);
  });
}

function FileUploader({
  version,
  limits,
  onChanged,
}: {
  version: AppVersionView;
  limits: UploadLimits;
  onChanged: () => void;
}) {
  const t = useTranslations('publish');
  const tp = useTranslations('platforms');
  const tErr = useTranslations('errors');
  const toMessage = useErrorMessage();
  const [source, setSource] = useState<'upload' | 'github'>('upload');
  const [platform, setPlatform] = useState<FilePlatform>('windows');
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    setError(null);
    if (file.size > limits.maxBytes) {
      setError(tErr('FILE_TOO_LARGE'));
      return;
    }
    setProgress(0);
    try {
      const target = await apiFetch<UploadTarget>(`/versions/${version.id}/upload-url`, {
        method: 'POST',
        body: { platform, fileName: file.name, size: file.size },
      });
      try {
        await putFile(target, file, setProgress);
      } catch {
        setError(t('uploadFailed'));
        return;
      }
      setFile(null);
      (event.target as HTMLFormElement).reset();
      onChanged();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setProgress(null);
    }
  }

  async function addLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!parseGithubLink(url)) {
      setError(tErr('LINK_NOT_ALLOWED'));
      return;
    }
    setAdding(true);
    try {
      await apiFetch(`/versions/${version.id}/github-link`, {
        method: 'POST',
        body: { platform, url: url.trim() },
      });
      setUrl('');
      onChanged();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setAdding(false);
    }
  }

  const github = source === 'github';
  return (
    <form
      onSubmit={(e) => void (github ? addLink(e) : upload(e))}
      className="flex flex-col gap-3"
      data-testid="uploader"
    >
      <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <legend className="mb-2 font-medium">{t('source')}</legend>
        {(['upload', 'github'] as const).map((value) => (
          <label key={value} className="flex items-center gap-2">
            <input
              type="radio"
              name={`source-${version.id}`}
              value={value}
              checked={source === value}
              disabled={progress !== null || adding}
              onChange={() => {
                setSource(value);
                setFile(null);
                setError(null);
              }}
              className="accent-accent"
            />
            {t(value === 'github' ? 'sourceGithub' : 'sourceUpload')}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <Field label={t('platform')} htmlFor={`platform-${version.id}`}>
          <Select
            id={`platform-${version.id}`}
            value={platform}
            onChange={(e) => setPlatform(e.target.value as FilePlatform)}
          >
            {FILE_PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {tp(p)}
              </option>
            ))}
          </Select>
        </Field>
        {github ? (
          <Field label={t('githubUrl')} htmlFor={`github-${version.id}`} hint={t('githubUrlHint')}>
            <Input
              id={`github-${version.id}`}
              type="url"
              required
              maxLength={GITHUB_URL_MAX}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-describedby={`github-${version.id}-hint`}
            />
          </Field>
        ) : (
          <Field label={t('file')} htmlFor={`file-${version.id}`}>
            <Input
              id={`file-${version.id}`}
              type="file"
              required
              accept={limits.types.map((type) => `.${type}`).join(',')}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="h-auto py-2"
            />
          </Field>
        )}
      </div>
      <p className="text-xs text-muted">
        {github
          ? t('githubNote')
          : t('allowedTypes', {
              types: limits.types.join(', '),
              size: formatBytes(limits.maxBytes),
            })}
      </p>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        disabled={github ? !url.trim() || adding : !file || progress !== null}
        className="self-start"
      >
        {github
          ? t(adding ? 'addingLink' : 'addLink')
          : progress === null
            ? t('upload')
            : t('uploading', { percent: progress })}
      </Button>
    </form>
  );
}

function VersionCard({
  version,
  limits,
  onChanged,
}: {
  version: AppVersionView;
  limits: UploadLimits;
  onChanged: () => void;
}) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const scanText = useScanResultText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(path: string, method: 'POST' | 'DELETE' = 'POST') {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(path, { method });
      onChanged();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const hasUploads = version.files.some((file) => file.githubRepository === null);
  const hasLinks = version.files.some((file) => file.githubRepository !== null);
  const hint =
    version.status === 'scanning'
      ? t(hasUploads ? 'publish.scanningHint' : 'publish.sendingHint')
      : version.status === 'in_review'
        ? version.publishing
          ? t('publish.publishingHint')
          : t(hasLinks ? 'publish.reviewLinkHint' : 'publish.reviewHint')
        : version.status === 'rejected'
          ? t('publish.rejectedHint')
          : version.status === 'scan_failed'
            ? t('publish.scanFailedHint')
            : version.status === 'taken_down'
              ? t('publish.takenDownHint')
              : null;

  return (
    <li
      className="flex flex-col gap-3 rounded-md border border-border p-4"
      data-testid="version-card"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{version.version}</span>
        <VersionStatusBadge status={version.status} />
        <span className="text-xs text-muted">{formatDate(version.createdAt)}</span>
      </div>
      {version.changelog.trim() ? (
        <p className="whitespace-pre-wrap text-sm text-fg/90">{version.changelog}</p>
      ) : null}
      {hint ? (
        <p role="status" className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      {version.rejectCode ? (
        <p className="text-sm text-danger" data-testid="reject-reason">
          {t('publish.reason', {
            reason:
              version.rejectCode === 'moderator' && version.rejectReason
                ? version.rejectReason
                : t(`apps.rejectCodes.${version.rejectCode}`),
          })}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">{t('publish.files')}</p>
        {version.files.length === 0 ? (
          <p className="text-sm text-muted">{t('publish.noFiles')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {version.files.map((file) => (
              <li key={file.id} className="flex flex-col gap-1 py-2" data-testid="version-file">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{t(`platforms.${file.platform}`)}</span>
                  <span className="text-muted">·</span>
                  <span className="break-all">{file.fileName}</span>
                  {file.size !== null ? (
                    <span className="text-xs text-muted">{formatBytes(file.size)}</span>
                  ) : null}
                  {version.status !== 'draft' || file.githubRepository ? (
                    <FileStatusBadge status={file.scanStatus} />
                  ) : null}
                  {version.status === 'draft' ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => void act(`/files/${file.id}`, 'DELETE')}
                    >
                      {t('publish.removeFile')}
                    </Button>
                  ) : null}
                </div>
                {file.externalUrl ? (
                  <a
                    href={file.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="break-all text-xs text-muted hover:underline"
                  >
                    {file.externalUrl}
                  </a>
                ) : null}
                {file.scanResult ? (
                  <p className="text-xs text-danger">{scanText(file.scanResult)}</p>
                ) : null}
                {file.sha256 ? (
                  <p className="text-xs text-muted">
                    {t('apps.sha256')}: <code className="break-all font-mono">{file.sha256}</code>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {version.status === 'draft' ? (
        <>
          <FileUploader version={version} limits={limits} onChanged={onChanged} />
          <p className="text-xs text-muted">{t('publish.submitHint')}</p>
          <Button
            disabled={busy || version.files.length === 0}
            onClick={() => void act(`/versions/${version.id}/submit`)}
            className="self-start"
          >
            {t('publish.submit')}
          </Button>
        </>
      ) : null}
      {version.status === 'scan_failed' ? (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void act(`/versions/${version.id}/retry`)}
          className="self-start"
        >
          {t('publish.retry')}
        </Button>
      ) : null}
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
    </li>
  );
}

function InfoForm({ app, onSaved }: { app: AppDetail; onSaved: (app: AppDetail) => void }) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setMessage(null);
    try {
      const saved = await apiFetch<AppDetail>(`/apps/${app.slug}`, {
        method: 'PATCH',
        body: {
          name: String(data.get('name')).trim(),
          summary: String(data.get('summary')).trim(),
          category: String(data.get('category')),
          description: String(data.get('description')),
        },
      });
      onSaved(saved);
      setMessage({ kind: 'success', text: t('form.saved') });
    } catch (err) {
      setMessage({ kind: 'error', text: toMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
      <Field label={t('publish.name')} htmlFor="info-name">
        <Input
          id="info-name"
          name="name"
          required
          minLength={APP_NAME_MIN}
          maxLength={APP_NAME_MAX}
          defaultValue={app.name}
        />
      </Field>
      <Field label={t('publish.summary')} htmlFor="info-summary" hint={t('publish.summaryHint')}>
        <Input
          id="info-summary"
          name="summary"
          required
          minLength={APP_SUMMARY_MIN}
          maxLength={APP_SUMMARY_MAX}
          defaultValue={app.summary}
          aria-describedby="info-summary-hint"
        />
      </Field>
      <Field label={t('publish.category')} htmlFor="info-category">
        <Select id="info-category" name="category" defaultValue={app.category}>
          {APP_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`appCategories.${c}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label={t('publish.description')}
        htmlFor="info-description"
        hint={t('publish.descriptionHint')}
      >
        <Textarea
          id="info-description"
          name="description"
          maxLength={APP_DESCRIPTION_MAX}
          defaultValue={app.description}
          aria-describedby="info-description-hint"
          className="min-h-32 font-mono"
        />
      </Field>
      {message ? <FormMessage kind={message.kind}>{message.text}</FormMessage> : null}
      <Button type="submit" variant="secondary" disabled={busy} className="self-start">
        {t('publish.save')}
      </Button>
    </form>
  );
}

function NewVersionForm({ app, onCreated }: { app: AppDetail; onCreated: () => void }) {
  const t = useTranslations('publish');
  const toMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/apps/${app.id}/versions`, {
        method: 'POST',
        body: {
          version: String(data.get('version')).trim(),
          changelog: String(data.get('changelog')),
        },
      });
      form.reset();
      onCreated();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      className="flex flex-col gap-4"
      data-testid="new-version"
    >
      <Field label={t('version')} htmlFor="version-number" hint={t('versionHint')}>
        <Input
          id="version-number"
          name="version"
          required
          pattern="[0-9A-Za-z][0-9A-Za-z.+\-]{0,31}"
          aria-describedby="version-number-hint"
          autoCapitalize="none"
          spellCheck={false}
        />
      </Field>
      <Field label={t('changelog')} htmlFor="version-changelog">
        <Textarea id="version-changelog" name="changelog" maxLength={CHANGELOG_MAX} />
      </Field>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      <Button type="submit" disabled={busy} className="self-start">
        {t('createVersion')}
      </Button>
    </form>
  );
}

function Manager({
  slug,
  limits,
  created,
}: {
  slug: string;
  limits: UploadLimits;
  created: boolean;
}) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const [app, setApp] = useState<AppDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setApp(await apiFetch<AppDetail>(`/apps/${encodeURIComponent(slug)}`));
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiRequestError && err.status === 404
          ? t('apps.notFoundBody')
          : toMessage(err),
      );
    }
  }, [slug, t, toMessage]);

  useEffect(() => {
    void load();
  }, [load]);

  // While the worker is busy (scanning or copying), refresh every few seconds; while a
  // moderator may decide at any moment, every ten seconds. Otherwise nothing changes by itself.
  const versions = app?.versions ?? [];
  const pollMs = versions.some((v) => v.status === 'scanning' || v.publishing)
    ? 3000
    : versions.some((v) => v.status === 'in_review')
      ? 10_000
      : null;
  useEffect(() => {
    if (pollMs === null) return;
    const timer = setInterval(() => void load(), pollMs);
    return () => clearInterval(timer);
  }, [pollMs, load]);

  if (error) return <FormMessage kind="error">{error}</FormMessage>;
  if (!app) return <p className="text-sm text-muted">{t('common.loading')}</p>;
  if (!app.viewerIsOwner)
    return <FormMessage kind="error">{t('errors.NOT_APP_OWNER')}</FormMessage>;

  const unfinished = app.versions.some((v) => UNFINISHED_VERSION_STATUSES.includes(v.status));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{app.name}</h1>
        <Link
          href={`/apps/${app.slug}`}
          className={buttonVariants({ variant: 'secondary', size: 'sm' })}
        >
          {t('publish.viewPage')}
        </Link>
      </div>
      {created ? <FormMessage kind="success">{t('publish.created')}</FormMessage> : null}

      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold">{t('publish.versionsTitle')}</h2>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {app.versions.length === 0 ? (
            <p className="text-sm text-muted">{t('publish.noVersions')}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {app.versions.map((version) => (
                <VersionCard
                  key={version.id}
                  version={version}
                  limits={limits}
                  onChanged={() => void load()}
                />
              ))}
            </ol>
          )}
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className="font-medium">{t('publish.newVersion')}</h3>
            {unfinished ? (
              <p className="text-sm text-muted">{t('publish.inProgress')}</p>
            ) : (
              <NewVersionForm app={app} onCreated={() => void load()} />
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold">{t('publish.infoTitle')}</h2>
        </CardHeader>
        <CardContent>
          <InfoForm app={app} onSaved={setApp} />
        </CardContent>
      </Card>
    </div>
  );
}

/** /publish/{slug}: the owner's view of one app. Every action is checked again by the API. */
export function AppManager(props: { slug: string; limits: UploadLimits; created: boolean }) {
  return <RequireSession>{() => <Manager {...props} />}</RequireSession>;
}
