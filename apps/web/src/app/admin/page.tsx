import { redirect } from 'next/navigation';

/** /admin opens on the reports, the moderators' daily work. */
export default function AdminIndexPage() {
  redirect('/admin/reports');
}
