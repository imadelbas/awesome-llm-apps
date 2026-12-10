import { pageCtx } from '@/lib/page';
import { teamView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card } from '@/components/shell';
import { PERMISSIONS } from '@/lib/auth';
import { dateFr } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function TeamPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('team', await searchParams);
  const users = await teamView();
  const roles = Object.keys(PERMISSIONS);

  return (
    <>
      <PageHead user={user} filters={filters} title="Équipe & RBAC" showFilters={false}
        subtitle="Matrice de permissions appliquée côté serveur sur chaque route et chaque page" />
      <div className="content">
        <Card title="Membres">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Membre</th><th>E-mail</th><th>Rôle</th><th>Périmètre</th><th>Depuis</th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={String(u.id)}>
                    <td><span className="row" style={{ gap: 8 }}><span className="avatar">{String(u.name).slice(0, 2).toUpperCase()}</span>{String(u.name)}</span></td>
                    <td className="mono dim">{String(u.email)}</td>
                    <td><span className={`pill-role ${String(u.role)}`}>{String(u.role)}</span></td>
                    <td className="dim" style={{ fontSize: 11 }}>{(u.stores as string[]).includes('*') ? 'tous les magasins' : (u.stores as string[]).join(', ')}</td>
                    <td className="dim mono" style={{ fontSize: 11 }}>{dateFr(String(u.created_at))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div style={{ marginTop: 14 }}>
          <Card title="Matrice des permissions">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Module</th>{roles.map((r) => <th key={r} className="right">{r}</th>)}</tr></thead>
                <tbody>
                  {Array.from(new Set(Object.values(PERMISSIONS).flat().concat('audit'))).filter((m) => m !== '*').sort().map((module) => (
                    <tr key={module}>
                      <td className="mono">{module}</td>
                      {roles.map((r) => {
                        const perms = PERMISSIONS[r];
                        const allowed = perms.includes('*') || perms.includes(module);
                        return <td key={r} className="right" style={{ color: allowed ? 'var(--accent)' : 'var(--txt-3)' }}>{allowed ? '✓' : '·'}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
