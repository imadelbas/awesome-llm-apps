import { pageCtx } from '@/lib/page';
import { can } from '@/lib/rbac';
import { dashboard, analyticsView } from '@/lib/services';
import { getWorkspace, health, cockpitKpis, kpiPrefs, KPI_LIBRARY } from '@/lib/workspace';
import { importHistory } from '@/lib/import';
import { PageHead } from '@/components/page-head';
import { Card, Banner, Tag, Empty } from '@/components/shell';
import { AreaChart, BarList, Gauge } from '@/components/charts';
import { money, num, pct, dateFr, dateTimeFr, relative } from '@/lib/format';
import { WorkspaceEditor } from './editor';

export const dynamic = 'force-dynamic';

/**
 * Cockpit personnalisé pour l'entreprise de l'utilisateur : KPI choisis,
 * objectifs, santé financière (seuil de rentabilité, marge de contribution,
 * runway) et contrôle de l'origine des données. Aucun chiffre n'est extrapolé :
 * ce qui n'est pas renseigné est affiché comme « à compléter ».
 */
export default async function MonCockpitPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, env, filters } = await pageCtx('dashboard', await searchParams);
  const [k, ws, prefs, data, finance, imports] = await Promise.all([
    cockpitKpis(filters),
    getWorkspace(env),
    kpiPrefs(env),
    dashboard(filters),
    analyticsView(filters, 'store'),
    importHistory(env, 6),
  ]);
  const h = health(k.raw, { start: k.period.start, end: k.period.end }, ws);
  const realRows = data.sourceMix.filter((m) => m.source !== 'demo');
  const demoRows = data.sourceMix.filter((m) => m.source === 'demo');
  const realRevenue = realRows.reduce((a, b) => a + b.revenue, 0);
  const demoRevenue = demoRows.reduce((a, b) => a + b.revenue, 0);
  const canEdit = can(user.role, 'team');
  const spark = data.series.current.map((s) => s.value);

  return (
    <>
      <PageHead
        user={user}
        title={`Mon cockpit — ${ws.name}`}
        subtitle={`${k.period.label} · ${dateFr(k.period.start)} → ${dateFr(k.period.end)}`}
        filters={filters}
      />
      <div className="content">
        {!h.fixedCostsDeclared && (
          <div style={{ marginBottom: 14 }}>
            <Banner>
              Renseignez vos <b>coûts fixes mensuels</b> et votre <b>trésorerie</b> (colonne de droite)
              pour obtenir votre seuil de rentabilité et votre runway. Sans ces valeurs, ils restent
              affichés « à compléter » plutôt qu’estimés.
            </Banner>
          </div>
        )}

        <div className="grid g3" style={{ marginBottom: 14 }}>
          <div style={{ gridColumn: 'span 2' }}>
            <Card title="Vos indicateurs" action={<Tag tone={realRevenue > 0 ? 'ok' : 'warn'}>
              {realRevenue > 0 ? 'données réelles présentes' : 'démo uniquement'}
            </Tag>}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {k.items.map((item) => (
                  <div key={item.key} className="ls-row" style={{ gap: 12 }}>
                    <span style={{ minWidth: 160, fontSize: 12.5 }}>{item.label}</span>
                    <b className="mono" style={{ fontSize: 14 }}>
                      {item.unit === 'currency' ? money(item.value) : item.unit === 'percent' ? pct(item.value) : num(item.value)}
                    </b>
                    <span className={`tag ${item.trend === 'flat' ? '' : (item.trend === 'up') === (KPI_LIBRARY.find((l) => l.key === item.key)?.goodUp ?? true) ? 'ok' : 'err'}`}>
                      {item.deltaPct === null ? 'n/a' : `${item.deltaPct > 0 ? '+' : ''}${item.deltaPct.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`}
                    </span>
                    <span className="spacer" />
                    {item.target !== null && item.target !== undefined ? (
                      <span className="dim" style={{ fontSize: 11 }}>
                        objectif {item.unit === 'percent' ? pct(item.target) : num(item.target)}
                        {item.targetGapPct !== null && item.targetGapPct !== undefined && (
                          <b style={{ color: item.targetGapPct >= 0 ? 'var(--accent)' : 'var(--red)', marginLeft: 6 }}>
                            {item.targetGapPct >= 0 ? '+' : ''}{item.targetGapPct} %
                          </b>
                        )}
                      </span>
                    ) : <span className="dim" style={{ fontSize: 11 }}>pas d’objectif</span>}
                  </div>
                ))}
              </div>
              <div className="dim" style={{ fontSize: 10.5, marginTop: 2 }}>
                périmètre : {filters.source === 'connector' ? 'données réelles' : filters.source === 'demo' ? 'démonstration' : 'toutes origines'}
                {' · '}{stopsLabel(filters.stores)} · {k.period.label}
              </div>
              <div className="hr" />
              <AreaChart data={data.series.current} compare={data.series.previous} format={(v) => money(v)} />
              <div className="dim" style={{ fontSize: 11 }}>CA net journalier · courbe pleine = période courante, pointillés = période précédente</div>
            </Card>
          </div>

          <Card title="Santé financière" action={<Tag tone={h.operatingResult >= 0 ? 'ok' : 'err'}>{h.operatingResult >= 0 ? 'rentable' : 'déficitaire'}</Tag>}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <div className="dim" style={{ fontSize: 11 }}>Marge de contribution (marge brute − pub)</div>
                <b className="mono" style={{ fontSize: 16 }}>{money(h.contributionMargin)}</b>
                <div className="dim" style={{ fontSize: 11 }}>{pct(h.contributionRatePct)} du CA net</div>
              </div>
              <div>
                <div className="dim" style={{ fontSize: 11 }}>Coûts fixes de la période</div>
                <b className="mono" style={{ fontSize: 16 }}>{h.fixedCostsDeclared ? money(h.fixedCosts) : 'à compléter'}</b>
              </div>
              <div>
                <div className="dim" style={{ fontSize: 11 }}>Résultat opérationnel</div>
                <b className="mono" style={{ fontSize: 16, color: h.operatingResult >= 0 ? 'var(--accent)' : 'var(--red)' }}>
                  {h.fixedCostsDeclared ? money(h.operatingResult) : money(h.contributionMargin)}
                </b>
                {!h.fixedCostsDeclared && <div className="dim" style={{ fontSize: 11 }}>avant coûts fixes non renseignés</div>}
              </div>
              <div className="hr" />
              <div>
                <div className="dim" style={{ fontSize: 11 }}>Seuil de rentabilité (CA à atteindre sur la période)</div>
                <b className="mono" style={{ fontSize: 15 }}>{h.breakevenRevenue === null ? 'à compléter' : money(h.breakevenRevenue)}</b>
                {h.breakevenGapRevenue !== null && (
                  <div className="dim" style={{ fontSize: 11 }}>
                    {h.breakevenGapRevenue >= 0 ? `dépassé de ${money(h.breakevenGapRevenue)}` : `manque ${money(Math.abs(h.breakevenGapRevenue))}`}
                  </div>
                )}
                {h.perDay && (
                  <div className="dim" style={{ fontSize: 11 }}>
                    {money(h.perDay.revenueNeeded)}/jour nécessaire · {money(h.perDay.revenueCurrent)}/jour réalisé
                  </div>
                )}
              </div>
              <Gauge value={Math.round((k.raw.marginPct / Math.max(1, ws.targetMarginPct)) * 100)} label={`Marge réalisée vs objectif ${pct(ws.targetMarginPct)}`} />
              <div>
                <div className="dim" style={{ fontSize: 11 }}>Runway</div>
                <b className="mono" style={{ fontSize: 15 }}>
                  {h.runwayMonths === null ? 'à compléter' : `${h.runwayMonths.toLocaleString('fr-FR')} mois`}
                </b>
                {h.runwayMonths === null && h.cashDeclared && (
                  <div className="dim" style={{ fontSize: 11 }}>résultat opérationnel positif : pas de brûlage</div>
                )}
              </div>
            </div>
          </Card>
        </div>

        <div className="grid g3" style={{ marginBottom: 14 }}>
          <Card title="D’où viennent vos chiffres">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="ls-row">
                <Tag tone={realRevenue > 0 ? 'ok' : ''}>réel</Tag>
                <b className="mono">{money(realRevenue)}</b>
                <span className="spacer" />
                <span className="dim" style={{ fontSize: 11 }}>{realRows.reduce((a, b) => a + b.orders, 0)} commandes</span>
              </div>
              <div className="ls-row">
                <Tag tone="violet">démo</Tag>
                <b className="mono">{money(demoRevenue)}</b>
                <span className="spacer" />
                <span className="dim" style={{ fontSize: 11 }}>{demoRows.reduce((a, b) => a + b.orders, 0)} commandes</span>
              </div>
              <div className="dim" style={{ fontSize: 11 }}>
                {filters.source
                  ? `Indicateurs limités aux données ${filters.source === 'connector' ? 'réelles' : 'de démonstration'}.`
                  : 'Indicateurs sur toutes les origines : choisissez « Connecteurs uniquement » ou « Démonstration uniquement » en haut de page pour isoler un périmètre.'}
              </div>
              <div className="hr" />
              <div className="dim" style={{ fontSize: 11 }}>
                Dernière synchronisation réussie : {relative(data.dataFreshness.lastSync)}
              </div>
              <a className="btn sm" href="/import">Importer mes données réelles</a>
            </div>
          </Card>

          <Card title="Résultat par magasin">
            <BarList
              rows={finance.rows.map((r) => ({ label: r.label, value: r.profit, hint: `${money(r.profit)} de marge · ${pct(r.marginPct)}` }))}
            />
            {finance.rows.length === 0 && <Empty>Aucune vente sur la période.</Empty>}
          </Card>

          <Card title="Derniers imports">
            {imports.length === 0 ? (
              <Empty>Aucun import : le cockpit affiche encore le jeu de démonstration.</Empty>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {imports.map((row) => (
                  <div key={String(row.id)}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <b style={{ fontSize: 12 }}>{String(row.file_name ?? 'import')}</b>
                      <span className="dim mono" style={{ fontSize: 10.5 }}>{dateTimeFr(String(row.created_at))}</span>
                    </div>
                    <div className="dim" style={{ fontSize: 11 }}>
                      {String(row.store_name)} · {num(Number(row.inserted))} créées, {num(Number(row.updated))} mises à jour, {num(Number(row.skipped))} ignorées
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="grid g2">
          <Card title="Paramètres de mon entreprise">
            <WorkspaceEditor
              workspace={ws}
              prefs={prefs.map((p) => ({ key: p.key, target: p.target }))}
              library={KPI_LIBRARY.map((l) => ({ key: l.key, label: l.label, unit: l.unit, hint: l.hint }))}
              canEdit={canEdit}
            />
          </Card>
          <Card title="Alertes et anomalies">
            {data.anomalies.length === 0 && data.alerts.length === 0 ? (
              <Empty>Rien à signaler.</Empty>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {data.anomalies.slice(0, 4).map((a) => (
                  <div key={a.day} className="ls-row">
                    <Tag tone={a.kind === 'creux' ? 'err' : 'warn'}>{a.kind}</Tag>
                    <span>{dateFr(a.day)}</span>
                    <span className="spacer" />
                    <span className="mono dim">{money(a.value)} · z {a.zscore}</span>
                  </div>
                ))}
                {data.alerts.slice(0, 5).map((a) => (
                  <div key={String(a.id)}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <b style={{ fontSize: 12 }}>{String(a.title)}</b>
                      <Tag tone={a.severity === 'critical' ? 'err' : a.severity === 'warning' ? 'warn' : 'info'}>{String(a.severity)}</Tag>
                    </div>
                    <div className="dim" style={{ fontSize: 11 }}>{String(a.body).slice(0, 140)}</div>
                  </div>
                ))}
              </div>
            )}
            <div style={{ marginTop: 12 }}>
              <Spark data={spark} />
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

const stopsLabel = (stores?: string[]) => (stores && stores.length ? `${stores.length} magasin(s)` : 'tous les magasins');

function Spark({ data }: { data: number[] }) {
  if (data.length < 2) return null;
  return <div className="dim" style={{ fontSize: 10.5 }}>{num(data.length)} jours de données · max {money(Math.max(...data))}</div>;
}
