import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { approvalsView } from '@/lib/services';
import { sessionEnv } from '@/lib/page';
import { Sidebar } from '@/components/sidebar-client';

export const dynamic = 'force-dynamic';

export default async function CockpitLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect('/login');
  const env = await sessionEnv();
  const { pending } = await approvalsView(env);
  return (
    <div className="shell">
      <Sidebar user={{ ...user, env }} pendingApprovals={pending} />
      <div className="main">{children}</div>
    </div>
  );
}
