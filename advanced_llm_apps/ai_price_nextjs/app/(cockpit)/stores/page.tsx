import { pageCtx } from '@/lib/page';
import { storesView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, StatusTag, Tag } from '@/components/shell';
import { BarList } from '@/components/charts';
import { money, num, pct, relative } from '@/lib/format';
import { StoreEditor } from './editor';
import { can } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export default async function StoresPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('dashboard', await searchParams);
  const data = await storesView(filters);
  const editable = can(user.role, 'store_admin');

  return (
    <>
      <PageHead user={user} filters={filters} title="Magasins & marques"
        subtitle="Master data : performance, stocks critiques et connecteurs par magasin" showStore={false} />
      <div className="content">
        <Card title="Magasins" action={<span className="dim" style={{ fontSize: 11 }}>{data.stores.length} magasins actifs</span>}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Magasin</th><th>Marque</th><th>Plateforme</th><th className="right">CA net</th>
                  <th className="right">Marge %</th><th className="right">Commandes</th><th className="right">Stocks critiques</th>
                  <th>Connecteurs</th><th>Statut</th>{editable && <th />}
                </tr>
              </thead>
              <tbody>
                {data.stores.map((s) => (
                  <tr key={s.id}>
                    <td><b>{s.name}</b><div className="dim" style={{ fontSize: 10.5 }}>{s.currency} · {s.market ?? '—'}</div></td>
                    <td>{s.brandName}</td>
                    <td><span className="mono dim">{s.platform}</span></td>
                    <td className="right mono">{money(s.revenue)}</td>
                    <td className="right mono">{pct(s.marginPct)}</td>
                    <td className="right mono">{num(s.orders)}</td>
                    <td className="right mono" style={{ color: s.lowStock > 0 ? 'var(--amber)' : undefined }}>
                      {num(s.lowStock)} / {num(s.products)}
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {s.integrations.map((i) => (
                          <span key={i.name} className="row" style={{ gap: 6, fontSize: 11 }}>
                            <StatusTag status={i.status} />
                            <span className="dim">{i.name} · {relative(i.last_sync_at)}</span>
                          </span>
                        ))}
                        {s.integrations.length === 0 && <span className="dim">aucun</span>}
                      </div>
                    </td>
                    <td><Tag tone={s.status === 'active' ? 'ok' : 'warn'}>{s.status}</Tag></td>
                    {editable && <td><StoreEditor id={s.id} name={s.name} status={s.status} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="grid g2" style={{ marginTop: 14 }}>
          <Card title="CA par magasin"><BarList rows={data.stores.map((s) => ({ label: String(s.name), value: s.revenue as number, hint: `${money(s.revenue)} · ${pct(s.sharePct as number)}` }))} /></Card>
          <Card title="Marge par magasin"><BarList rows={data.stores.map((s) => ({ label: String(s.name), value: s.profit as number, hint: `${money(s.profit as number)} · ${pct(s.marginPct)}` }))} /></Card>
        </div>
      </div>
    </>
  );
}
