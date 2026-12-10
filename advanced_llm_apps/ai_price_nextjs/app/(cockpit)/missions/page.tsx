import { pageCtx } from '@/lib/page';
import { missionsView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, Banner, StatusTag, Tag } from '@/components/shell';
import { num, pct } from '@/lib/format';
import { MissionActions, MissionForm } from './actions';

export const dynamic = 'force-dynamic';

export default async function MissionsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('missions', await searchParams);
  const data = await missionsView(filters.env);
  const groups: Array<{ key: string; label: string }> = [
    { key: 'draft', label: 'Brouillons' },
    { key: 'awaiting_approval', label: 'En attente d’approbation' },
    { key: 'running', label: 'En cours' },
    { key: 'paused', label: 'En pause' },
    { key: 'done', label: 'Terminées' },
    { key: 'cancelled', label: 'Annulées' },
  ];

  return (
    <>
      <PageHead user={user} filters={filters} title="Mission Control" showFilters={false}
        subtitle="Objectifs confiés aux agents, budget de tokens et validation humaine" />
      <div className="content">
        {data.killSwitch && (
          <div style={{ marginBottom: 14 }}>
            <Banner tone="err">Kill switch actif : démarrer ou reprendre une mission renvoie 423.</Banner>
          </div>
        )}
        <Card title="Missions actives" action={<MissionForm agents={data.missions.length ? [] : []} multi />}>
          <div className="kb">
            {groups.map((g) => {
              const items = data.missions.filter((m) => m.status === g.key);
              return (
                <div className="kb-col" key={g.key}>
                  <h4>{g.label} · {items.length}</h4>
                  {items.map((m) => (
                    <div className="kb-card" key={m.id}>
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <b style={{ fontSize: 12 }}>{m.title}</b>
                        <Tag tone={m.priority === 'high' ? 'err' : m.priority === 'low' ? '' : 'warn'}>{m.priority}</Tag>
                      </div>
                      <div className="dim" style={{ fontSize: 11, marginTop: 4 }}>{m.objective.slice(0, 120)}</div>
                      <div className="gauge" style={{ marginTop: 8 }}>
                        <i style={{ ['--p' as string]: Math.min(100, m.progressPct) }} />
                      </div>
                      <div className="who">
                        {num(m.tokenUsed)} / {num(m.tokenBudget)} tokens · {pct(m.progressPct, 0)}
                      </div>
                      <div className="who">{m.agents.join(', ') || 'aucun agent'}</div>
                      <MissionActions id={m.id} status={m.status} killSwitch={data.killSwitch} />
                    </div>
                  ))}
                  {items.length === 0 && <div className="dim" style={{ fontSize: 11 }}>—</div>}
                </div>
              );
            })}
          </div>
        </Card>

        <Card title="Détail des missions" >
          <div className="table-wrap">
            <table>
              <thead><tr><th>Mission</th><th>Objectif</th><th>Agents</th><th>Priorité</th><th className="right">Budget</th><th>Statut</th></tr></thead>
              <tbody>
                {data.missions.map((m) => (
                  <tr key={m.id}>
                    <td><b>{m.title}</b></td>
                    <td className="dim" style={{ maxWidth: 420, fontSize: 11.5 }}>{m.objective}</td>
                    <td className="dim" style={{ fontSize: 11 }}>{m.agents.join(', ') || '—'}</td>
                    <td><Tag tone={m.priority === 'high' ? 'err' : 'warn'}>{m.priority}</Tag></td>
                    <td className="right mono">{num(m.tokenBudget)}</td>
                    <td><StatusTag status={m.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
