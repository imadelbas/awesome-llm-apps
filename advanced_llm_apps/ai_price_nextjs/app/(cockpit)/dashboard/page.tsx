import { pageCtx } from '@/lib/page';
import { dashboard, freshness } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, Banner, StatusTag, Tag } from '@/components/shell';
import { AreaChart, BarList, KpiTile } from '@/components/charts';
import { CommandBar } from '@/components/client';
import { eur, money, num, pct, relative, dateFr } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, env, filters } = await pageCtx('dashboard', await searchParams);
  const data = await dashboard(filters);
  const fresh = await freshness(env);
  const k = data.kpis;
  const spark = data.series.current.map((s) => s.value);
  const tile = (key: string) => k.items.find((i) => i.key === key)!;

  return (
    <>
      <PageHead user={user} filters={filters} title="Tableau de bord" subtitle={`Vue consolidée · ${k.period.label}`} />
      <div className="content">
        {fresh.broken.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <Banner>
              <span>
                Source indisponible : <b>{fresh.broken.join(', ')}</b>. Les métriques correspondantes ne sont pas
                extrapolées — elles sont marquées indisponibles dans les modules concernés.
              </span>
            </Banner>
          </div>
        )}

        <div className="grid g4" style={{ marginBottom: 14 }}>
          <KpiTile label="CA net" value={money(tile('revenueNet').value)} delta={tile('revenueNet').deltaPct}
            trend={tile('revenueNet').trend} spark={spark} />
          <KpiTile label="Marge brute" value={money(tile('grossProfit').value)} delta={tile('grossProfit').deltaPct}
            trend={tile('grossProfit').trend} sub={`${pct(tile('marginPct').value)} de marge nette`} />
          <KpiTile label="ROAS mélangé" value={tile('roas').value.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}
            delta={tile('roas').deltaPct} trend={tile('roas').trend} sub={`dépense ${money(tile('adSpend').value)}`} />
          <KpiTile label="CAC" value={money(tile('cac').value)} delta={tile('cac').deltaPct} trend={tile('cac').trend}
            sub={`${num(tile('newCustomers').value)} nouveaux clients`} goodUp={false} />
        </div>

        <div className="grid g3" style={{ marginBottom: 14 }}>
          <div style={{ gridColumn: 'span 2' }}>
            <Card title="CA net — période courante vs précédente">
              <AreaChart data={data.series.current} compare={data.series.previous} format={(v) => money(v)} />
              <div className="row dim" style={{ fontSize: 11, marginTop: 6 }}>
                <span style={{ borderBottom: '2px solid var(--accent)', paddingBottom: 2 }}>courante</span>
                <span style={{ borderBottom: '2px dashed var(--txt-3)', paddingBottom: 2 }}>précédente</span>
              </div>
            </Card>
          </div>
          <Card title="Origine des données" action={<Tag tone={data.sourceMix.some((m) => m.source === 'connector') ? 'ok' : 'warn'}>
            {data.sourceMix.some((m) => m.source === 'connector') ? 'connecteurs actifs' : 'démo seule'}
          </Tag>}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {data.sourceMix.map((m) => (
                <div key={m.source} className="ls-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <b>{m.source === 'connector' ? 'Connecteurs' : 'Démonstration'}</b>
                    <span className="mono dim">{money(m.revenue)}</span>
                  </div>
                  <div className="dim" style={{ fontSize: 11 }}>
                    {num(m.orders)} commandes · {dateFr(m.from)} → {dateFr(m.to)}
                  </div>
                </div>
              ))}
              <div className="dim" style={{ fontSize: 11 }}>
                Dernière synchronisation réussie : {relative(fresh.lastSync)}
              </div>
            </div>
          </Card>
        </div>

        <div className="grid g2" style={{ marginBottom: 14 }}>
          <Card title="Performance par magasin">
            <BarList rows={data.stores.map((s) => ({ label: s.label, value: s.revenue, hint: `${money(s.revenue)} · ${pct(s.marginPct)}` }))} />
          </Card>
          <Card title="Canaux d’acquisition">
            <BarList rows={data.channels.map((c) => ({ label: c.label, value: c.revenue, hint: `${money(c.revenue)} · ${c.sharePct} %` }))} />
          </Card>
        </div>

        <div className="grid g3" style={{ marginBottom: 14 }}>
          <Card title="Publicité par plateforme">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Plateforme</th><th className="right">Dépense</th><th className="right">ROAS</th></tr></thead>
                <tbody>
                  {data.platforms.map((p) => (
                    <tr key={p.key}>
                      <td>{p.label}</td>
                      <td className="right mono">{money(p.spend)}</td>
                      <td className="right mono" style={{ color: p.roas >= 3 ? 'var(--accent)' : p.roas >= 1.5 ? 'var(--amber)' : 'var(--red)' }}>
                        {p.roas.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Anomalies détectées">
            {data.anomalies.length === 0 ? <div className="empty">Aucune anomalie au-delà de 2 écarts-types.</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {data.anomalies.slice(0, 5).map((a) => (
                  <div key={a.day} className="ls-row">
                    <Tag tone={a.kind === 'creux' ? 'err' : 'warn'}>{a.kind}</Tag>
                    <span>{dateFr(a.day)}</span>
                    <span className="spacer" />
                    <span className="mono dim">{money(a.value)} · z {a.zscore}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card title="Alertes récentes">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {data.alerts.map((a) => (
                <div key={String(a.id)}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <b style={{ fontSize: 12.5 }}>{String(a.title)}</b>
                    <Tag tone={a.severity === 'critical' ? 'err' : a.severity === 'warning' ? 'warn' : 'info'}>{String(a.severity)}</Tag>
                  </div>
                  <div className="dim" style={{ fontSize: 11.5 }}>{String(a.body).slice(0, 160)}</div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="grid g2" style={{ marginBottom: 14 }}>
          <Card title="Top produits">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Produit</th><th className="right">CA</th><th className="right">Marge</th><th className="right">Unités</th></tr></thead>
                <tbody>
                  {data.products.map((p) => (
                    <tr key={p.key}>
                      <td>{p.label}</td>
                      <td className="right mono">{money(p.revenue)}</td>
                      <td className="right mono">{pct(p.marginPct)}</td>
                      <td className="right mono">{num(p.units ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Marques">
            <BarList rows={data.brands.map((b) => ({ label: b.label, value: b.revenue, hint: `${money(b.revenue)} · ${b.sharePct} %` }))} />
          </Card>
        </div>

        <CommandBar suggestions={[
          'Pourquoi le CA a-t-il baissé cette semaine ?',
          'Quel magasin est le plus rentable ?',
          'Prévision de CA sur 2 semaines',
          'Où en sont les intégrations ?',
        ]} />
      </div>
    </>
  );
}
