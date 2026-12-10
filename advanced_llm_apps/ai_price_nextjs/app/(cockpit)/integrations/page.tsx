import { pageCtx } from '@/lib/page';
import { integrationsView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, StatusTag, Tag } from '@/components/shell';
import { Gauge } from '@/components/charts';
import { dateTimeFr, relative } from '@/lib/format';
import { IntegrationActions, SyncAllButton, CredentialsForm } from './actions';

export const dynamic = 'force-dynamic';

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('integrations', await searchParams);
  const data = await integrationsView(filters.env);
  const byId = new Map(data.catalog.map((c) => [c.kind, c]));

  return (
    <>
      <PageHead user={user} filters={filters} title="Intégrations" showFilters={false}
        subtitle="Connecteurs réels : credentials chiffrés, synchronisation incrémentale, webhooks signés"
      />
      <div className="content">
        <div className="grid g4" style={{ marginBottom: 14 }}>
          <Card title="Santé du parc"><Gauge value={data.health} label="connecteurs opérationnels" /></Card>
          <Card title="Configurés">
            <div style={{ fontSize: 24, fontWeight: 700 }}>{data.configured} <small className="dim" style={{ fontSize: 13 }}>/ {data.total}</small></div>
            <div className="dim" style={{ fontSize: 11.5 }}>credentials enregistrés et chiffrés</div>
          </Card>
          <Card title="En incident">
            <div style={{ fontSize: 24, fontWeight: 700, color: (data.byStatus.error ?? 0) > 0 ? 'var(--red)' : 'var(--accent)' }}>
              {data.byStatus.error ?? 0}
            </div>
            <div className="dim" style={{ fontSize: 11.5 }}>dernière erreur conservée et affichée</div>
          </Card>
          <Card title="Synchronisation globale">
            <SyncAllButton />
            <div className="dim" style={{ fontSize: 11, marginTop: 8 }}>
              Chaque synchronisation avance un curseur : aucune donnée n’est re-téléchargée inutilement.
            </div>
          </Card>
        </div>

        <Card title="Connecteurs">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Intégration</th><th>Type</th><th>Statut</th><th>Dernière sync</th>
                  <th className="right">Erreurs</th><th>Dernière erreur</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.integrations.map((i) => {
                  const catalog = byId.get(i.kind);
                  const hint = (i.config as Record<string, unknown>)?.shop_domain ?? (i.config as Record<string, unknown>)?.ad_account_id ?? '';
                  return (
                    <tr key={i.id}>
                      <td>
                        <b>{i.name}</b>
                        <div className="dim" style={{ fontSize: 10.5 }}>
                          {catalog?.label ?? i.kind}{hint ? ` · ${String(hint)}` : ''}
                        </div>
                        <div className="dim mono" style={{ fontSize: 10 }}>
                          {i.configured ? i.secret_hint : 'aucun secret enregistré'}
                        </div>
                      </td>
                      <td className="mono dim">{i.kind}</td>
                      <td><StatusTag status={i.status} /></td>
                      <td className="dim" style={{ fontSize: 11.5 }}>
                        {relative(i.last_sync_at)}
                        {i.token_expires_at && <div style={{ fontSize: 10 }}>jeton exp. {dateTimeFr(i.token_expires_at)}</div>}
                      </td>
                      <td className="right mono">{i.error_count}</td>
                      <td className="dim" style={{ fontSize: 11, maxWidth: 260 }}>{i.last_error ?? '—'}</td>
                      <td>
                        <IntegrationActions id={i.id} kind={i.kind} configured={i.configured}
                          syncable={catalog?.capabilities.pull ?? false} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="dim" style={{ fontSize: 11, marginTop: 10 }}>
            Les secrets ne quittent jamais le serveur : l’API ne renvoie que leur existence et une empreinte.
            Un connecteur en erreur reste affiché en erreur — aucune valeur n’est inventée pour combler le manque.
          </div>
        </Card>

        <div className="grid g2" style={{ marginTop: 14 }}>
          <Card title="Configurer un connecteur">
            <CredentialsForm catalog={data.catalog.map((c) => ({ kind: c.kind, label: c.label, fields: c.fields }))} />
          </Card>
          <Card title="Journal de synchronisation">
            <div className="table-wrap" style={{ maxHeight: 420 }}>
              <table>
                <thead><tr><th>Quand</th><th>Intégration</th><th>Action</th><th>Résultat</th><th className="right">Latence</th><th className="right">Lignes</th></tr></thead>
                <tbody>
                  {data.logs.map((l) => (
                    <tr key={String(l.id)}>
                      <td className="dim mono" style={{ fontSize: 11 }}>{dateTimeFr(String(l.at))}</td>
                      <td>{String(l.integration)}</td>
                      <td className="mono dim">{String(l.action)}</td>
                      <td>
                        <Tag tone={l.ok ? 'ok' : 'err'}>{l.ok ? 'succès' : 'échec'}</Tag>
                        {Boolean(l.message) && <div className="dim" style={{ fontSize: 10.5, maxWidth: 240 }}>{String(l.message).slice(0, 90)}</div>}
                      </td>
                      <td className="right mono">{l.latency_ms ? `${String(l.latency_ms)} ms` : '—'}</td>
                      <td className="right mono">{l.records === null ? '—' : String(l.records)}</td>
                    </tr>
                  ))}
                  {data.logs.length === 0 && <tr><td colSpan={6} className="dim">Aucune synchronisation encore exécutée.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
