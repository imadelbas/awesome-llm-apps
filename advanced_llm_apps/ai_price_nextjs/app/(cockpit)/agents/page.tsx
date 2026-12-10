import { pageCtx } from '@/lib/page';
import { agentsView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, Banner, StatusTag, Tag } from '@/components/shell';
import { dateTimeFr, money, num, pct, relative } from '@/lib/format';
import { AgentActions, AgentForm } from './actions';

export const dynamic = 'force-dynamic';

export default async function AgentsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('agents', await searchParams);
  const data = await agentsView(filters.env);

  return (
    <>
      <PageHead user={user} filters={filters} title="Agents IA" showFilters={false}
        subtitle={`${data.agents.length} agents · ${num(data.totals.runs)} exécutions · taux de succès ${pct(data.totals.successRate)}`} />
      <div className="content">
        {data.killSwitch && (
          <div style={{ marginBottom: 14 }}>
            <Banner tone="err">
              Kill switch actif : toute exécution d’agent est refusée côté serveur (HTTP 423). L’interface ne permet pas
              de contourner ce verrou.
            </Banner>
          </div>
        )}

        <div className="grid g4" style={{ marginBottom: 14 }}>
          <Card title="Exécutions"><div style={{ fontSize: 24, fontWeight: 700 }}>{num(data.totals.runs)}</div></Card>
          <Card title="Taux de succès"><div style={{ fontSize: 24, fontWeight: 700, color: data.totals.successRate >= 90 ? 'var(--accent)' : 'var(--amber)' }}>{pct(data.totals.successRate)}</div></Card>
          <Card title="Tokens consommés"><div style={{ fontSize: 24, fontWeight: 700 }}>{num(data.totals.tokens)}</div></Card>
          <Card title="Coût cumulé"><div style={{ fontSize: 24, fontWeight: 700 }}>{data.totals.costUsd.toLocaleString('fr-FR', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })}</div></Card>
        </div>

        <Card title="Agents" action={<AgentForm />}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Agent</th><th>Rôle</th><th>Couche</th><th>Modèle</th><th>Outils</th><th>Statut</th><th>Actions</th></tr></thead>
              <tbody>
                {data.agents.map((a) => (
                  <tr key={String(a.id)}>
                    <td><b>{String(a.name)}</b></td>
                    <td className="dim">{String(a.role)}</td>
                    <td><Tag tone={String(a.layer) === 'v2' ? 'violet' : 'info'}>{String(a.layer)}</Tag></td>
                    <td className="mono dim">{String(a.model)}</td>
                    <td className="dim" style={{ fontSize: 11 }}>{(a.tools as string[]).join(', ') || '—'}</td>
                    <td><StatusTag status={String(a.status)} /></td>
                    <td>
                      <AgentActions id={String(a.id)} status={String(a.status)} killSwitch={data.killSwitch} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Dernières exécutions" action={<span className="dim" style={{ fontSize: 11 }}>le résumé provient de l’assistant analytique, pas d’un texte généré libre</span>}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Démarré</th><th>Agent</th><th>Statut</th><th className="right">Latence</th><th className="right">Tokens</th><th className="right">Coût</th><th>Résumé</th></tr></thead>
              <tbody>
                {data.runs.map((r) => (
                  <tr key={String(r.id)}>
                    <td className="dim mono" style={{ fontSize: 11 }}>{dateTimeFr(String(r.started_at))}</td>
                    <td>{String(r.agent_name)}</td>
                    <td><StatusTag status={String(r.status)} /></td>
                    <td className="right mono">{num(Number(r.latency_ms))} ms</td>
                    <td className="right mono">{num(Number(r.tokens))}</td>
                    <td className="right mono">{Number(r.cost_usd).toFixed(4)} $</td>
                    <td className="dim" style={{ fontSize: 11, maxWidth: 340 }}>{String(r.summary ?? '').slice(0, 120)}</td>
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
