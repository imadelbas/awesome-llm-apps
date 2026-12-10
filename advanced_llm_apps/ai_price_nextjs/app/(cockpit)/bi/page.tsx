import { pageCtx } from '@/lib/page';
import { biInsights } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, Tag } from '@/components/shell';
import { money, pct } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function BiPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('bi', await searchParams);
  const data = await biInsights(filters);
  const k = data.kpis;

  return (
    <>
      <PageHead user={user} filters={filters} title="Business Intelligence"
        subtitle="Constats calculés sur les données, chacun avec sa requête source" />
      <div className="content">
        <div className="grid g2" style={{ marginBottom: 14 }}>
          <Card title="Indicateurs consolidés">
            <table>
              <tbody>
                {k.items.slice(0, 8).map((i) => (
                  <tr key={i.key}>
                    <td>{i.label}</td>
                    <td className="right mono" style={{ fontWeight: 600 }}>
                      {i.unit === 'currency' ? money(i.value) : i.unit === 'percent' ? pct(i.value) : i.unit === 'ratio'
                        ? i.value.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) : Math.round(i.value).toLocaleString('fr-FR')}
                    </td>
                    <td className="right mono dim" style={{ width: 90 }}>
                      {i.deltaPct === null ? '—' : `${i.deltaPct > 0 ? '+' : ''}${i.deltaPct} %`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="dim" style={{ fontSize: 11, marginTop: 8 }}>
              Période analysée : {k.period.label} ({k.period.start} → {k.period.end})
            </div>
          </Card>
          <Card title="Méthode">
            <div className="dim" style={{ fontSize: 12, lineHeight: 1.8 }}>
              Chaque constat est produit par une requête agrégée sur <span className="mono">orders</span>,
              <span className="mono"> ad_metrics</span> et <span className="mono">stores</span>, puis étiqueté avec sa
              source. Les prévisions proviennent d’une régression linéaire avec saisonnalité hebdomadaire
              (intervalle à 80 %). Aucune valeur n’est estimée en l’absence de données : les volumes manquants
              sont signalés comme indisponibles.
            </div>
            <div className="hr" />
            <div className="row" style={{ gap: 8 }}>
              <Tag tone="ok">requêtes réelles</Tag>
              <Tag tone="info">sources citées</Tag>
              <Tag tone="violet">séparation démo / connecteurs</Tag>
            </div>
          </Card>
        </div>

        <Card title="Constats">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {data.insights.map((insight) => (
              <div key={insight.title} className={`insight ${insight.severity}`}>
                <b>{insight.title}</b>
                <p>{insight.body}</p>
                <div className="dim mono" style={{ fontSize: 10.5, marginTop: 4 }}>source : {insight.source}</div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
