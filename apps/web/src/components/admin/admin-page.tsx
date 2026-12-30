import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AppShell } from '../app-shell';
import { LinkTabs } from '../tabs';

export type AdminTab = 'review' | 'reports' | 'users' | 'audit';
const TABS: AdminTab[] = ['review', 'reports', 'users', 'audit'];

/** /admin pages: one heading and the tabs "review queue, reports, users, log" (B: /admin). */
export async function AdminPage({ tab, children }: { tab: AdminTab; children: ReactNode }) {
  const t = await getTranslations('admin');
  return (
    <AppShell activePath="/admin">
      <h1 className="mb-2 text-2xl font-semibold tracking-tight">{t('title')}</h1>
      <p className="mb-4 text-sm text-muted">{t('intro')}</p>
      <LinkTabs
        label={t('title')}
        tabs={TABS.map((name) => ({
          href: `/admin/${name}`,
          label: t(`tabs.${name}`),
          active: name === tab,
        }))}
      />
      {children}
    </AppShell>
  );
}
