import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AdminPage } from '@/components/admin/admin-page';
import { UsersPanel } from '@/components/admin/users-panel';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('admin.tabs'))('users') };
}

export default function AdminUsersPanelPage() {
  return (
    <AdminPage tab="users">
      <UsersPanel />
    </AdminPage>
  );
}
