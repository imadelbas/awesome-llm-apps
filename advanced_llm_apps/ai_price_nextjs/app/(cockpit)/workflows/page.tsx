import { pageCtx } from '@/lib/page';
import { workflowsView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, Banner, StatusTag, Tag } from '@/components/shell';
import { dateTimeFr, pct, relative } from '@/lib/format';
import { WorkflowActions, RunLog } from './actions';

export const dynamic = 'force-dynamic';

const NODE_LABEL: Record<string, string> = {
  trigger: 'déclencheur', condition: 'condition', agent: 'agent',
  approval: 'approbation', action: 'action', notify: 'notification',
};

export default async function WorkflowsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('workflows', await searchParams);
  const data = await workflowsView(filters.env);

  return (
    <>
      <PageHead user={user} filters={filters} title="Automatisation" showFilters={false}
        subtitle={`${data.workflows.length} workflows · ${data.runs.length} exécutions récentes`} />
      <div className="content">
        {data.killSwitch && (
          <div style={{ marginBottom: 14 }}><Banner tone="err">Kill switch actif : aucune exécution de workflow n’est possible (HTTP 423).</Banner></div>
        )}

        {data.workflows.map((w) => (
          <Card key={w.id} title={w.name} action={
            <div className="row" style={{ gap: 8 }}>
              <StatusTag status={w.status} />
              <span className="dim" style={{ fontSize: 11 }}>
                {w.runCount} exécutions · {pct(w.successRate)} de succès · {relative(w.lastRunAt)}
              </span>
              <WorkflowActions id={w.id} status={w.status} killSwitch={data.killSwitch} />
            </div>
          }>
            <p className="dim" style={{ fontSize: 12, marginTop: 0 }}>{w.description}</p>
            <div className="canvas" style={{ height: 240 }}>
              {w.nodes.map((n) => (
                <div key={n.id} className={`node ${n.type}`}
                  style={{ left: `${(n.x / 1100) * 100}%`, top: `${(n.y / 340) * 100}%` }}>
                  <span className="nt">{NODE_LABEL[n.type] ?? n.type}</span>
                  <b>{n.label}</b>
                </div>
              ))}
            </div>
            <div className="row dim" style={{ fontSize: 11, marginTop: 8 }}>
              <span>déclencheur : <span className="mono">{String((w.trigger as { type?: string }).type ?? '—')}</span></span>
              <span>· {w.nodes.length} nœuds</span>
              {w.nodes.some((n) => n.type === 'approval') && <Tag tone="warn">contient une approbation</Tag>}
            </div>
          </Card>
        ))}

        <div style={{ marginTop: 14 }}>
          <Card title="Exécutions récentes">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {data.runs.map((r) => (
                <div key={r.id} className="card" style={{ padding: 12, background: 'rgba(255,255,255,.02)' }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <b style={{ fontSize: 12.5 }}>{r.workflow}</b>
                    <span className="row" style={{ gap: 8 }}>
                      <span className="dim mono" style={{ fontSize: 10.5 }}>{dateTimeFr(r.startedAt)}</span>
                      <StatusTag status={r.status} />
                    </span>
                  </div>
                  <RunLog log={r.log} />
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
