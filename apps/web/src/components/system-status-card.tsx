import { Card, CardContent, CardHeader, CardTitle, cn } from '@itp/ui';
import { getTranslations } from 'next-intl/server';
import type { ApiHealthState } from '@/lib/api';

export async function SystemStatusCard({ state }: { state: ApiHealthState }) {
  const t = await getTranslations('status');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <p role="status" data-state={state} className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              'inline-block size-2 rounded-full',
              state === 'ok' ? 'bg-accent' : 'bg-danger',
            )}
          />
          {t(state)}
        </p>
      </CardContent>
    </Card>
  );
}
