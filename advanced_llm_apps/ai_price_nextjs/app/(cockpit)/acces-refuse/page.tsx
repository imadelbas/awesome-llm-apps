import Link from 'next/link';
import { currentUser } from '@/lib/auth';
import { PERMISSIONS } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

const LABEL: Record<string, string> = {
  dashboard: 'Tableau de bord', analytics: 'Analytique', finance: 'Centre financier', ads: 'Publicité',
  bi: 'Business Intelligence', agents: 'Agents IA', missions: 'Mission Control', workflows: 'Automatisation',
  operations: 'Opérations', integrations: 'Intégrations', reports: 'Reporting', approvals: 'Approbations',
  team: 'Équipe & RBAC', kill_switch: 'Kill switch', store_admin: 'Administration magasin',
};

/** Page de refus RBAC : le contrôle a déjà eu lieu côté serveur. */
export default async function ForbiddenPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { module = '' } = await searchParams;
  const user = await currentUser();
  const label = LABEL[module] ?? module;

  return (
    <>
      <header className="topbar">
        <div>
          <h1>Accès refusé</h1>
          <div className="sub">Contrôle des permissions effectué côté serveur</div>
        </div>
      </header>
      <div className="content">
        <div className="card" style={{ maxWidth: 640 }}>
          <h3 style={{ marginTop: 0 }}>Module « {label} »</h3>
          <p className="muted" style={{ fontSize: 13 }}>
            Votre rôle <b>{user?.role ?? 'inconnu'}</b> ne couvre pas ce module. La tentative a été journalisée
            dans le journal d’audit.
          </p>
          <p className="dim" style={{ fontSize: 12 }}>
            Modules autorisés : {(user ? PERMISSIONS[user.role] ?? [] : []).includes('*')
              ? 'tous' : (user ? (PERMISSIONS[user.role] ?? []).join(', ') : '—')}
          </p>
          <Link className="btn" href="/dashboard">Retour au tableau de bord</Link>
        </div>
      </div>
    </>
  );
}
