import { Card, CardContent } from '@itp/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';

const STEPS = [
  { key: 'ask', href: '/posts/new?type=question' },
  { key: 'write', href: '/posts/new' },
  { key: 'publish', href: '/publish' },
] as const;

/** Shown on the home feed while nothing has been posted yet: where a new member can start. */
export async function GettingStarted() {
  const t = await getTranslations('gettingStarted');
  return (
    <Card data-testid="getting-started">
      <CardContent className="flex flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold text-fg">{t('title')}</h2>
          <p className="text-sm text-muted">{t('lead')}</p>
        </div>
        <ul className="grid gap-3 sm:grid-cols-3">
          {STEPS.map((step) => (
            <li key={step.key}>
              <Link
                href={step.href}
                className="flex h-full flex-col gap-1 rounded-md border border-border p-3 transition-colors hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="font-medium text-fg">{t(`${step.key}.title`)}</span>
                <span className="text-xs text-muted">{t(`${step.key}.text`)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
