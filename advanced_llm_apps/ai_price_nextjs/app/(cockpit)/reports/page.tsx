import { pageCtx } from '@/lib/page';
import { reportsView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, Tag } from '@/components/shell';
import { money, pct, num } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('reports', await searchParams);
  const data = await reportsView(filters.env);
  const kpis = data.preview.kpis as Record<string, number>;

  return (
    <>
      <PageHead user={user} filters={filters} title="Reporting" showFilters={false}
        subtitle="Rapports planifiés et synthèse exécutive ancrée sur les données" />
      <div className="content">
        <div className="grid g2" style={{ marginBottom: 14 }}>
          <Card title={data.preview.title}>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 12.8, lineHeight: 1.7 }}>{data.preview.summary}</div>
            <div className="hr" />
            <div className="grid g3" style={{ gap: 8 }}>
              <div><div className="dim" style={{ fontSize: 10.5 }}>CA net</div><b className="mono">{money(kpis.revenueNet)}</b></div>
              <div><div className="dim" style={{ fontSize: 10.5 }}>Marge brute</div><b className="mono">{money(kpis.grossProfit)}</b></div>
              <div><div className="dim" style={{ fontSize: 10.5 }}>Marge %</div><b className="mono">{pct(kpis.marginPct)}</b></div>
              <div><div className="dim" style={{ fontSize: 10.5 }}>ROAS</div><b className="mono">{kpis.roas?.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}</b></div>
              <div><div className="dim" style={{ fontSize: 10.5 }}>CAC</div><b className="mono">{money(kpis.cac)}</b></div>
              <div><div className="dim" style={{ fontSize: 10.5 }}>Commandes</div><b className="mono">{num(kpis.orders)}</b></div>
            </div>
            <div className="dim" style={{ fontSize: 10.5, marginTop: 10 }}>
              Sources : {(data.preview.sources as Array<{ label: string }>).map((s) => s.label).join(' · ')}
            </div>
          </Card>
          <Card title="Planifications">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {data.schedules.map((s) => (
                <div key={s.report} className="ls-row">
                  <div>
                    <b style={{ fontSize: 12.5 }}>{s.report}</b>
                    <div className="dim" style={{ fontSize: 11 }}>{s.recipients}</div>
                  </div>
                  <span className="spacer" />
                  <Tag tone="info">{s.nextRun}</Tag>
                </div>
              ))}
            </div>
            <div className="dim" style={{ fontSize: 11, marginTop: 10 }}>
              Les planifications sont exécutées par les workflows d’automatisation ; aucun rapport n’est
              généré sans données réelles sur la période.
            </div>
          </Card>
        </div>

        <Card title="Catalogue de rapports">
          <div className="table-wrap">
            <table>
              <thead><tr><th>Rapport</th><th>Format</th><th>Cadence</th><th>Sections</th></tr></thead>
              <tbody>
                {data.catalog.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.name}</b></td>
                    <td><Tag tone="violet">{r.format}</Tag></td>
                    <td className="dim">{r.cadence}</td>
                    <td className="dim" style={{ fontSize: 11 }}>{r.sections.join(' · ')}</td>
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
