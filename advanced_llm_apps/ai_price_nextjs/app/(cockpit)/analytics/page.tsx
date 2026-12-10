import Link from 'next/link';
import { pageCtx, filterQuery } from '@/lib/page';
import { analyticsView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, Empty, Tag } from '@/components/shell';
import { AreaChart, BarList, KpiTile } from '@/components/charts';
import { money, num, pct, dateFr } from '@/lib/format';

export const dynamic = 'force-dynamic';

const DIMS = [
  { key: 'store', label: 'Magasins' },
  { key: 'brand', label: 'Marques' },
  { key: 'channel', label: 'Canaux' },
  { key: 'product', label: 'Produits' },
] as const;

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const search = await searchParams;
  const { user, filters } = await pageCtx('analytics', search);
  const dim = (DIMS.find((d) => d.key === (search.dim ?? 'store')) ?? DIMS[0]).key;
  const data = await analyticsView(filters, dim);
  const k = data.kpis;
  const tile = (key: string) => k.items.find((i) => i.key === key)!;
  const total = data.totals;

  return (
    <>
      <PageHead user={user} filters={filters} title="Analytique revenus"
        subtitle={`${k.period.label} · ${dateFr(k.period.start)} → ${dateFr(k.period.end)}`} />
      <div className="content">
        <div className="tabs">
          {DIMS.map((d) => (
            <Link key={d.key} className={dim === d.key ? 'active' : ''} href={`/analytics?${filterQuery(filters)}&dim=${d.key}`}>
              {d.label}
            </Link>
          ))}
        </div>

        <div className="grid g4" style={{ marginBottom: 14 }}>
          <KpiTile label="CA net" value={money(total.revenueNet)} delta={tile('revenueNet').deltaPct} trend={tile('revenueNet').trend} />
          <KpiTile label="Commandes" value={num(total.orders)} delta={tile('orders').deltaPct} trend={tile('orders').trend}
            sub={`panier moyen ${money(total.aov)}`} />
          <KpiTile label="Marge brute" value={money(total.grossProfit)} delta={tile('grossProfit').deltaPct}
            trend={tile('grossProfit').trend} sub={pct(total.marginPct)} />
          <KpiTile label="Taux de retour" value={pct(total.returnRate)} delta={tile('returnRate').deltaPct}
            trend={tile('returnRate').trend} goodUp={false} />
        </div>

        <div className="grid g3" style={{ marginBottom: 14 }}>
          <div style={{ gridColumn: 'span 2' }}>
            <Card title="CA net — réalisé vs période précédente">
              <AreaChart data={data.series.current} compare={data.series.previous} format={(v) => money(v)} />
            </Card>
          </div>
          <Card title="Prévision 14 jours" action={<Tag tone="info">{data.forecast.method.split('(')[0]}</Tag>}>
            {data.forecast.forecast.length === 0 ? <Empty>Historique insuffisant.</Empty> : (
              <>
                <AreaChart height={160} color="var(--violet)"
                  data={data.forecast.forecast.map((p) => ({ day: p.day, value: p.value }))} format={(v) => money(v)} />
                <div className="dim" style={{ fontSize: 11.5, marginTop: 8 }}>
                  Total prévu : <b className="mono">{money(data.forecast.forecast.reduce((a, p) => a + p.value, 0))}</b><br />
                  RMSE {money(data.forecast.rmse)} · fourchette à 80 % de confiance
                </div>
              </>
            )}
          </Card>
        </div>

        <div className="grid g3">
          <div style={{ gridColumn: 'span 2' }}>
            <Card title={`Détail par ${DIMS.find((d) => d.key === dim)!.label.toLowerCase()}`}>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Libellé</th><th className="right">CA net</th><th className="right">Marge</th>
                      <th className="right">Marge %</th><th className="right">Commandes</th><th className="right">Part</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.key}>
                        <td>{r.label}</td>
                        <td className="right mono">{money(r.revenue)}</td>
                        <td className="right mono">{money(r.profit)}</td>
                        <td className="right mono">{pct(r.marginPct)}</td>
                        <td className="right mono">{num(r.orders)}</td>
                        <td className="right mono dim">{pct(r.sharePct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {data.pareto && (
              <Card title="Pareto produits (80/20)">
                <div className="dim" style={{ fontSize: 12, marginBottom: 8 }}>
                  <b className="mono">{data.pareto.productsFor80}</b> produits génèrent 80 % du CA.
                </div>
                <BarList rows={data.pareto.items.slice(0, 8).map((i) => ({
                  label: i.label, value: i.revenue, hint: `${money(i.revenue)} · cum. ${i.cumSharePct} %`,
                }))} />
              </Card>
            )}
            <Card title="Anomalies (|z| ≥ 2)">
              {data.anomalies.length === 0 ? <Empty>Aucune anomalie détectée.</Empty> : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {data.anomalies.slice(0, 6).map((a) => (
                    <div key={a.day} className="ls-row">
                      <Tag tone={a.kind === 'creux' ? 'err' : 'warn'}>{a.kind}</Tag>
                      <span>{dateFr(a.day)}</span>
                      <span className="spacer" />
                      <span className="mono dim">z {a.zscore}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            <Card title="Origine des lignes">
              {data.sourceMix.map((m) => (
                <div key={m.source} className="ls-row">
                  <Tag tone={m.source === 'connector' ? 'ok' : 'violet'}>{m.source === 'connector' ? 'connecteur' : 'démo'}</Tag>
                  <span className="mono dim">{num(m.orders)} cmd · {money(m.revenue)}</span>
                </div>
              ))}
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
