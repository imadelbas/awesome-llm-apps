import { pageCtx } from '@/lib/page';
import { financeView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, Banner } from '@/components/shell';
import { BarList, AreaChart } from '@/components/charts';
import { money, num, pct, eur } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('finance', await searchParams);
  const data = await financeView(filters);
  const pl = data.pl;

  return (
    <>
      <PageHead user={user} filters={filters} title="Centre financier" subtitle={`P&L, trésorerie et budget · ${pl.totals.orders} commandes`} />
      <div className="content">
        {pl.ebitda < 0 && <div style={{ marginBottom: 14 }}><Banner tone="err">EBITDA négatif sur la période : les charges publicitaires dépassent la marge brute.</Banner></div>}
        <div className="grid g3" style={{ marginBottom: 14 }}>
          <Card title="Compte de résultat">
            <table>
              <tbody>
                {pl.lines.map((l) => (
                  <tr key={l.label} style={{ fontWeight: l.kind === 'total' ? 700 : l.kind === 'subtotal' ? 600 : 400 }}>
                    <td style={{ color: l.kind === 'minus' ? 'var(--txt-2)' : undefined }}>{l.label}</td>
                    <td className="right mono" style={{ color: l.kind === 'total' ? (l.amount >= 0 ? 'var(--accent)' : 'var(--red)') : undefined }}>
                      {l.amount < 0 ? `(${money(Math.abs(l.amount))})` : money(l.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="dim" style={{ fontSize: 11.5, marginTop: 10 }}>
              Point mort publicitaire : {pl.breakeven === null ? 'non atteint' : money(pl.breakeven)} ·
              marge nette {pct(pl.marginPct)}
            </div>
          </Card>
          <Card title="Trésorerie mensuelle">
            <AreaChart height={180} data={data.cashflow.map((c) => ({ day: c.month, value: c.balance }))} format={(v) => money(v)} />
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table>
                <thead><tr><th>Mois</th><th className="right">Encaissé</th><th className="right">Pub</th><th className="right">Solde</th></tr></thead>
                <tbody>
                  {data.cashflow.map((c) => (
                    <tr key={c.month}>
                      <td className="mono">{c.month}</td>
                      <td className="right mono">{money(c.in)}</td>
                      <td className="right mono dim">{money(c.ads)}</td>
                      <td className="right mono" style={{ color: c.balance >= 0 ? 'var(--accent)' : 'var(--red)' }}>{money(c.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Card title="Budget publicitaire">
              <div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5 }}>
                <span className="muted">Prévu</span><span className="mono">{money(data.budgetAds.planned)}</span>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5, marginTop: 6 }}>
                <span className="muted">Réalisé</span><span className="mono">{money(data.budgetAds.actual)}</span>
              </div>
              <div className="gauge" style={{ marginTop: 10 }}>
                <i style={{ ['--p' as string]: Math.min(100, (data.budgetAds.actual / (data.budgetAds.planned || 1)) * 100) }} />
              </div>
              <div className="dim" style={{ fontSize: 11, marginTop: 6 }}>
                Écart {pct(((data.budgetAds.actual - data.budgetAds.planned) / (data.budgetAds.planned || 1)) * 100)}
              </div>
            </Card>
            <Card title="Marge par magasin">
              <BarList rows={data.stores.map((s) => ({ label: s.label, value: s.profit, hint: `${money(s.profit)} · ${pct(s.marginPct)}` }))} />
            </Card>
            <Card title="Top contributeurs produit">
              <BarList rows={data.products.slice(0, 6).map((p) => ({ label: p.label, value: p.profit, hint: money(p.profit) }))} />
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
