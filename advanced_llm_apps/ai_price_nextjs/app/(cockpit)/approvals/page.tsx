import { pageCtx } from '@/lib/page';
import { approvalsView } from '@/lib/services';
import { PageHead } from '@/components/page-head';
import { Card, StatusTag, Tag } from '@/components/shell';
import { dateTimeFr } from '@/lib/format';
import { ApprovalActions } from './actions';

export const dynamic = 'force-dynamic';

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { user, filters } = await pageCtx('approvals', await searchParams);
  const data = await approvalsView(filters.env);
  const rows = data.approvals as Array<Record<string, unknown>>;
  const pending = rows.filter((r) => String(r.status) === 'pending');
  const decided = rows.filter((r) => String(r.status) !== 'pending');

  return (
    <>
      <PageHead user={user} filters={filters} title="Approbations" showFilters={false}
        subtitle={`${pending.length} demande(s) en attente · décision irréversible et journalisée`} />
      <div className="content">
        <Card title="En attente de décision">
          {pending.length === 0 ? <div className="empty">Aucune demande en attente.</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {pending.map((a) => (
                <div key={String(a.id)} className="card" style={{ padding: 14, background: 'rgba(255,255,255,.02)' }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <div>
                      <b>{String(a.action)}</b>
                      <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{String(a.justification)}</div>
                    </div>
                    <Tag tone={String(a.risk) === 'high' ? 'err' : 'warn'}>risque {String(a.risk)}</Tag>
                  </div>
                  <div className="grid g3" style={{ marginTop: 10, gap: 8 }}>
                    <div className="dim" style={{ fontSize: 11 }}>Impact attendu<br /><span className="muted">{String(a.expected_impact ?? '—')}</span></div>
                    <div className="dim" style={{ fontSize: 11 }}>Demandé par<br /><span className="muted">{String(a.requested_by)}</span></div>
                    <div className="dim" style={{ fontSize: 11 }}>Quand<br /><span className="muted">{dateTimeFr(String(a.requested_at))}</span></div>
                  </div>
                  <div className="mono dim" style={{ fontSize: 10.5, marginTop: 8 }}>paramètres : {JSON.stringify(a.params)}</div>
                  <ApprovalActions id={String(a.id)} />
                </div>
              ))}
            </div>
          )}
        </Card>

        <div style={{ marginTop: 14 }}>
          <Card title="Historique des décisions">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Action</th><th>Justification</th><th>Statut</th><th>Décidé par</th><th>Quand</th><th>Note</th></tr></thead>
                <tbody>
                  {decided.map((a) => (
                    <tr key={String(a.id)}>
                      <td className="mono">{String(a.action)}</td>
                      <td className="dim" style={{ fontSize: 11.5, maxWidth: 300 }}>{String(a.justification)}</td>
                      <td><StatusTag status={String(a.status)} /></td>
                      <td className="dim">{String(a.decided_by ?? '—')}</td>
                      <td className="dim mono" style={{ fontSize: 11 }}>{dateTimeFr(String(a.decided_at))}</td>
                      <td className="dim" style={{ fontSize: 11 }}>{String(a.decision_note ?? '')}</td>
                    </tr>
                  ))}
                  {decided.length === 0 && <tr><td colSpan={6} className="dim">Aucune décision enregistrée.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="dim" style={{ fontSize: 11, marginTop: 8 }}>
              Une demande déjà traitée ne peut pas être rejouée : la seconde décision renvoie 409.
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
