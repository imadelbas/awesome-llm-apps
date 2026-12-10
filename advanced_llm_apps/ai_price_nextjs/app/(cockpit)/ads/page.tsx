import { pageCtx } from '@/lib/page';
import { adsView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, Banner, Empty, StatusTag, Tag } from '@/components/shell';
import { AreaChart } from '@/components/charts';
import { money, num, pct, relative } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function AdsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('ads', await searchParams);
  const data = await adsView(filters);

  return (
    <>
      <PageHead user={user} filters={filters} title="Publicité" subtitle="Performance par plateforme et par campagne" />
      <div className="content">
        {data.unavailable.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <Banner tone="err">
              <span>
                <b>{data.unavailable.join(', ')}</b> : connecteur en incident. Les métriques de cette plateforme ne sont
                pas extrapolées — elles apparaissent avec les dernières valeurs réellement collectées.
              </span>
            </Banner>
          </div>
        )}

        <div className="grid g3" style={{ marginBottom: 14 }}>
          <div style={{ gridColumn: 'span 2' }}>
            <Card title="Dépense publicitaire quotidienne">
              <AreaChart data={data.series} color="var(--accent-2)" format={(v) => money(v)} />
            </Card>
          </div>
          <Card title="Budget & santé des connecteurs">
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5 }}>
              <span className="muted">Budget quotidien planifié</span><span className="mono">{money(data.budget.planned)}</span>
            </div>
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5, marginTop: 6 }}>
              <span className="muted">Dépense moyenne / jour</span><span className="mono">{money(data.budget.daily)}</span>
            </div>
            <div className="hr" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {data.integrationHealth.map((i) => (
                <div key={i.kind} className="row" style={{ justifyContent: 'space-between' }}>
                  <span>{i.name}</span>
                  <span className="row" style={{ gap: 8 }}>
                    <span className="dim mono" style={{ fontSize: 10.5 }}>{relative(i.lastSync)}</span>
                    <StatusTag status={i.status} />
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="grid g2" style={{ marginBottom: 14 }}>
          <Card title="Par plateforme">
            <table>
              <thead><tr><th>Plateforme</th><th className="right">Dépense</th><th className="right">Revenu</th><th className="right">ROAS</th><th className="right">CPA</th><th className="right">CTR</th></tr></thead>
              <tbody>
                {data.platforms.map((p) => (
                  <tr key={p.key}>
                    <td>{p.label}</td>
                    <td className="right mono">{money(p.spend)}</td>
                    <td className="right mono">{money(p.revenue)}</td>
                    <td className="right mono" style={{ color: p.roas >= 3 ? 'var(--accent)' : p.roas >= 1.5 ? 'var(--amber)' : 'var(--red)' }}>
                      {p.roas.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}
                    </td>
                    <td className="right mono">{money(p.cpa)}</td>
                    <td className="right mono">{pct(p.ctr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card title="Anomalies de dépense">
            {data.anomalies.length === 0 ? <Empty>Aucune dérive détectée.</Empty> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {data.anomalies.slice(0, 6).map((a) => (
                  <div key={a.day} className="ls-row">
                    <Tag tone={a.kind === 'creux' ? 'err' : 'warn'}>{a.kind}</Tag>
                    <span className="mono">{a.day}</span>
                    <span className="spacer" />
                    <span className="mono dim">{money(a.value)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <Card title="Campagnes" action={<span className="dim" style={{ fontSize: 11 }}>score = ROAS normalisé</span>}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Campagne</th><th className="right">Dépense</th><th className="right">Revenu</th><th className="right">ROAS</th>
                  <th className="right">Conversions</th><th className="right">CPA</th><th className="right">Score</th><th>Recommandation</th>
                </tr>
              </thead>
              <tbody>
                {data.campaigns.map((c) => (
                  <tr key={c.key}>
                    <td>{c.label}</td>
                    <td className="right mono">{money(c.spend)}</td>
                    <td className="right mono">{money(c.revenue)}</td>
                    <td className="right mono">{c.roas.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}</td>
                    <td className="right mono">{num(c.conversions)}</td>
                    <td className="right mono">{money(c.cpa)}</td>
                    <td className="right mono">{c.score}</td>
                    <td>
                      <Tag tone={c.recommendation === 'à scaler' ? 'ok' : c.recommendation === 'à optimiser' ? 'warn' : 'err'}>
                        {c.recommendation}
                      </Tag>
                    </td>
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
