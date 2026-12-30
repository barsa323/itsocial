import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AdminPage } from '@/components/admin/admin-page';
import { AuditPanel } from '@/components/admin/audit-panel';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('admin.tabs'))('audit') };
}

export default function AdminAuditPanelPage() {
  return (
    <AdminPage tab="audit">
      <AuditPanel />
    </AdminPage>
  );
}
