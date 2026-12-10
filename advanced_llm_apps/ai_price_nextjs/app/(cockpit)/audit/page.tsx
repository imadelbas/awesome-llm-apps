import { pageCtx } from '@/lib/page';
import { listAudit } from '@/lib/audit';
import { PageHead } from '@/components/page-head';
import { Card, Tag } from '@/components/shell';
import { dateTimeFr } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, env, filters } = await pageCtx('team', await searchParams);
  const entries = await listAudit(env, 200) as Array<Record<string, unknown>>;

  return (
    <>
      <PageHead user={user} filters={filters} title="Journal d’audit" showFilters={false}
        subtitle={`${entries.length} évènements · environnement ${env === 'prod' ? 'production' : 'simulation'}`} />
      <div className="content">
        <Card title="Évènements">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Horodatage</th><th>Acteur</th><th>Action</th><th>Cible</th><th>Détail</th></tr></thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={String(e.id)}>
                    <td className="mono dim" style={{ fontSize: 11 }}>{dateTimeFr(String(e.at))}</td>
                    <td>{String(e.actor)}</td>
                    <td>
                      <Tag tone={String(e.action).startsWith('rbac.denied') ? 'err'
                        : String(e.action).startsWith('kill_switch') ? 'warn'
                        : String(e.action).startsWith('approval') ? 'info' : ''}>
                        {String(e.action)}
                      </Tag>
                    </td>
                    <td className="mono dim">{String(e.target ?? '—')}</td>
                    <td className="dim" style={{ fontSize: 11, maxWidth: 460 }}>{String(e.detail ?? '')}</td>
                  </tr>
                ))}
                {entries.length === 0 && <tr><td colSpan={5} className="dim">Aucun évènement.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="dim" style={{ fontSize: 11, marginTop: 8 }}>
            Chaque action sensible (connexion, changement d’environnement, kill switch, approbation,
            synchronisation, exécution d’agent ou de workflow, refus RBAC) écrit une ligne ici.
          </div>
        </Card>
      </div>
    </>
  );
}
