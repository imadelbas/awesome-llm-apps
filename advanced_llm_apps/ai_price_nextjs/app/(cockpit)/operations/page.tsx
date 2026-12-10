import { pageCtx } from '@/lib/page';
import { operationsView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, StatusTag, Tag } from '@/components/shell';
import { money, num, pct } from '@/lib/format';
import { TaskActions, TaskForm } from './actions';

export const dynamic = 'force-dynamic';

export default async function OperationsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('operations', await searchParams);
  const data = await operationsView(filters.env);
  const cols: Array<{ key: string; label: string }> = [
    { key: 'todo', label: 'À faire' }, { key: 'doing', label: 'En cours' },
    { key: 'review', label: 'En revue' }, { key: 'done', label: 'Terminé' },
  ];

  return (
    <>
      <PageHead user={user} filters={filters} title="Opérations" showFilters={false}
        subtitle={`${data.lowStock} SKU sous le seuil · ${data.tickets.length} tickets support`} />
      <div className="content">
        <Card title="Kanban des tâches" action={<TaskForm />}>
          <div className="kb">
            {cols.map((col) => {
              const items = data.tasks.filter((t) => String(t.status) === col.key);
              return (
                <div className="kb-col" key={col.key}>
                  <h4>{col.label} · {items.length}</h4>
                  {items.map((t) => (
                    <div className="kb-card" key={String(t.id)}>
                      <div>{String(t.title)}</div>
                      <div className="who">{String(t.assignee ?? 'non assignée')} · <Tag tone={String(t.priority) === 'high' ? 'err' : ''}>{String(t.priority)}</Tag></div>
                      <TaskActions id={String(t.id)} status={String(t.status)} />
                    </div>
                  ))}
                  {items.length === 0 && <div className="dim" style={{ fontSize: 11 }}>—</div>}
                </div>
              );
            })}
          </div>
        </Card>

        <div className="grid g2" style={{ marginTop: 14 }}>
          <Card title="Stocks à risque">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Produit</th><th>Magasin</th><th className="right">Stock</th><th className="right">Seuil</th><th className="right">Vendu</th><th className="right">Marge</th></tr></thead>
                <tbody>
                  {data.products.filter((p) => p.alert).map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className="dim">{p.storeName}</td>
                      <td className="right mono" style={{ color: 'var(--red)' }}>{num(p.stock)}</td>
                      <td className="right mono dim">{num(p.reorderAt)}</td>
                      <td className="right mono">{num(p.unitsSold)}</td>
                      <td className="right mono">{pct(p.marginPct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.products.filter((p) => p.alert).length === 0 && <div className="empty">Aucun SKU sous son seuil.</div>}
          </Card>
          <Card title="Tickets support">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {data.tickets.map((t) => (
                <div key={String(t.id)} className="card" style={{ padding: 12, background: 'rgba(255,255,255,.02)' }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <b style={{ fontSize: 12.5 }}>{String(t.subject)}</b>
                    <StatusTag status={String(t.status)} />
                  </div>
                  <div className="dim" style={{ fontSize: 11.5, marginTop: 4 }}>{String(t.body).slice(0, 140)}</div>
                  {Boolean(t.ai_reply) && (
                    <div className="src" style={{ fontSize: 11 }}>Brouillon IA : {String(t.ai_reply).slice(0, 160)}</div>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>

        <Card title="Catalogue produits" action={<span className="dim" style={{ fontSize: 11 }}>{data.products.length} SKU</span>}>
          <div className="table-wrap">
            <table>
              <thead><tr><th>SKU</th><th>Produit</th><th>Magasin</th><th className="right">Prix</th><th className="right">Coût</th><th className="right">Marge %</th><th className="right">Stock</th><th className="right">Vendus</th><th className="right">Profit</th></tr></thead>
              <tbody>
                {data.products.map((p) => (
                  <tr key={p.id}>
                    <td className="mono dim">{p.sku}</td>
                    <td>{p.name}</td>
                    <td className="dim">{p.storeName}</td>
                    <td className="right mono">{money(p.price)}</td>
                    <td className="right mono dim">{money(p.cost)}</td>
                    <td className="right mono">{pct(p.marginPct)}</td>
                    <td className="right mono" style={{ color: p.alert ? 'var(--red)' : undefined }}>{num(p.stock)}</td>
                    <td className="right mono">{num(p.unitsSold)}</td>
                    <td className="right mono">{money(p.profitTotal)}</td>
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
