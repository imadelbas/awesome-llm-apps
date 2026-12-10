import { pageCtx } from '@/lib/page';
import { storesView } from '@/lib/services';
import { importHistory, ORDER_COLUMNS, PRODUCT_COLUMNS } from '@/lib/import';
import { PageHead } from '@/components/page-head';
import { Card, Empty, Tag } from '@/components/shell';
import { num, dateTimeFr } from '@/lib/format';
import { ImportForm } from './form';

export const dynamic = 'force-dynamic';

/** Import de vos données réelles : commandes ou catalogue produits (CSV). */
export default async function ImportPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, env, filters } = await pageCtx('integrations', await searchParams);
  const [storeView, history] = await Promise.all([
    storesView({ ...filters }),
    importHistory(env, 25),
  ]);
  const list = storeView.stores.map((s) => ({ id: s.id, name: s.name, currency: s.currency }));

  return (
    <>
      <PageHead
        user={user}
        title="Importer mes données"
        subtitle="CSV exporté depuis Shopify, WooCommerce, Stripe ou Excel — analysé avant écriture"
        filters={filters}
        showStore={false}
      />
      <div className="content">
        <div className="grid g3" style={{ marginBottom: 14 }}>
          <div style={{ gridColumn: 'span 2' }}>
            <Card title="Fichier à importer">
              <ImportForm stores={list} />
            </Card>
          </div>
          <Card title="Colonnes reconnues">
            <div className="dim" style={{ fontSize: 11.5, marginBottom: 6 }}>
              L’en-tête peut être en français ou en anglais ; les accents, majuscules et séparateurs
              (<span className="mono">,</span> <span className="mono">;</span> <span className="mono">tabulation</span>) sont détectés automatiquement.
            </div>
            <div className="dim" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.08em', margin: '8px 0 4px' }}>Commandes</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {ORDER_COLUMNS.map((c) => (
                <span key={c.key} className={`tag ${c.required ? 'warn' : ''}`} title={c.help}>{c.label}{c.required ? ' *' : ''}</span>
              ))}
            </div>
            <div className="dim" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.08em', margin: '10px 0 4px' }}>Produits</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {PRODUCT_COLUMNS.map((c) => (
                <span key={c.key} className={`tag ${c.required ? 'warn' : ''}`} title={c.help}>{c.label}{c.required ? ' *' : ''}</span>
              ))}
            </div>
            <div className="hr" />
            <div className="dim" style={{ fontSize: 11.5, lineHeight: 1.7 }}>
              Une commande peut apparaître sur plusieurs lignes (une par article) : elles sont regroupées
              via le numéro de commande. Réimporter le même fichier met à jour les commandes existantes
              sans les dupliquer.<br /><br />
              <b>Sans coût unitaire</b>, la marge sera calculée à 0 € : le cockpit l’indiquera.
              Les données importées sont marquées « réelles » et ne se mélangent jamais à la démo.
            </div>
          </Card>
        </div>

        <Card title="Historique des imports">
          {history.length === 0 ? (
            <Empty>Aucun import pour le moment.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Date</th><th>Fichier</th><th>Magasin</th><th className="right">Lignes</th><th className="right">Créées</th><th className="right">Mises à jour</th><th className="right">Ignorées</th><th>Auteur</th></tr>
                </thead>
                <tbody>
                  {history.map((row) => (
                    <tr key={String(row.id)}>
                      <td className="mono dim">{dateTimeFr(String(row.created_at))}</td>
                      <td>{String(row.file_name ?? '—')}</td>
                      <td>{String(row.store_name)}</td>
                      <td className="right mono">{num(Number(row.rows))}</td>
                      <td className="right mono">{num(Number(row.inserted))}</td>
                      <td className="right mono">{num(Number(row.updated))}</td>
                      <td className="right mono">{Number(row.skipped) > 0 ? <Tag tone="warn">{num(Number(row.skipped))}</Tag> : '0'}</td>
                      <td className="dim">{String(row.author ?? '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
