'use client';

import {
  APP_CATEGORIES,
  APP_DESCRIPTION_MAX,
  APP_NAME_MAX,
  APP_NAME_MIN,
  APP_SUMMARY_MAX,
  APP_SUMMARY_MIN,
  type AppDetail,
  type AppSummary,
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
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { FormMessage } from '../form-message';
import { RequireSession } from '../require-session';
import { useErrorMessage } from '../use-error-message';

function MyApps() {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const [apps, setApps] = useState<AppSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<AppSummary[]>('/me/apps')
      .then(setApps)
      .catch((err: unknown) => setError(toMessage(err)));
  }, [toMessage]);

  return (
    <Card>
      <CardHeader>
        <h2 className="text-lg font-semibold">{t('publish.myApps')}</h2>
      </CardHeader>
      <CardContent>
        {error ? <FormMessage kind="error">{error}</FormMessage> : null}
        {apps === null && !error ? (
          <p className="text-sm text-muted">{t('common.loading')}</p>
        ) : null}
        {apps?.length === 0 ? <p className="text-sm text-muted">{t('publish.noApps')}</p> : null}
        {apps && apps.length > 0 ? (
          <ul className="flex flex-col divide-y divide-border" data-testid="my-apps">
            {apps.map((app) => (
              <li key={app.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{app.name}</p>
                  <p className="text-xs text-muted">
                    /apps/{app.slug}
                    {app.latestVersion ? ` · ${app.latestVersion}` : ''}
                  </p>
                </div>
                <Link
                  href={`/publish/${app.slug}`}
                  className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                >
                  {t('apps.manage')}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

function NewAppForm() {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const app = await apiFetch<AppDetail>('/apps', {
        method: 'POST',
        body: {
          name: String(data.get('name')).trim(),
          slug: String(data.get('slug')).trim(),
          summary: String(data.get('summary')).trim(),
          category: String(data.get('category')),
          description: String(data.get('description')),
        },
      });
      router.push(`/publish/${app.slug}?created=1`);
    } catch (err) {
      setError(toMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <h2 className="text-lg font-semibold">{t('publish.newApp')}</h2>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
          <Field label={t('publish.name')} htmlFor="app-name">
            <Input
              id="app-name"
              name="name"
              required
              minLength={APP_NAME_MIN}
              maxLength={APP_NAME_MAX}
            />
          </Field>
          <Field label={t('publish.slug')} htmlFor="app-slug" hint={t('publish.slugHint')}>
            <Input
              id="app-slug"
              name="slug"
              required
              pattern="[a-z0-9][a-z0-9\-]{1,48}[a-z0-9]"
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby="app-slug-hint"
            />
          </Field>
          <Field label={t('publish.summary')} htmlFor="app-summary" hint={t('publish.summaryHint')}>
            <Input
              id="app-summary"
              name="summary"
              required
              minLength={APP_SUMMARY_MIN}
              maxLength={APP_SUMMARY_MAX}
              aria-describedby="app-summary-hint"
            />
          </Field>
          <Field label={t('publish.category')} htmlFor="app-category">
            <Select id="app-category" name="category" defaultValue="developer-tools">
              {APP_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`appCategories.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t('publish.description')}
            htmlFor="app-description"
            hint={t('publish.descriptionHint')}
          >
            <Textarea
              id="app-description"
              name="description"
              maxLength={APP_DESCRIPTION_MAX}
              aria-describedby="app-description-hint"
              className="min-h-32 font-mono"
            />
          </Field>
          {error ? <FormMessage kind="error">{error}</FormMessage> : null}
          <Button type="submit" disabled={busy} className="self-start">
            {t('publish.create')}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

/** /publish: the developer's apps and the form for a new one. The API checks the role again. */
export function PublishHome() {
  const t = useTranslations('publish');
  return (
    <RequireSession>
      {(user) =>
        user.roles.includes('developer') ? (
          <div className="flex flex-col gap-4">
            <MyApps />
            <NewAppForm />
          </div>
        ) : (
          <Card>
            <CardContent className="flex flex-col items-start gap-3 pt-6">
              <p className="text-sm">{t('needDeveloper')}</p>
              <Link href="/settings" className={buttonVariants({ size: 'sm' })}>
                {t('toSettings')}
              </Link>
            </CardContent>
          </Card>
        )
      }
    </RequireSession>
  );
}
