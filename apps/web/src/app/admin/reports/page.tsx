import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AdminPage } from '@/components/admin/admin-page';
import { ReportsPanel } from '@/components/admin/reports-panel';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('admin.tabs'))('reports') };
}

export default function AdminReportsPanelPage() {
  return (
    <AdminPage tab="reports">
      <ReportsPanel />
    </AdminPage>
  );
}
