'use client';

import { useState } from 'react';
import { api, useRefresh } from '@/components/client';
import { StatusTag } from '@/components/shell';

export function WorkflowActions({ id, status, killSwitch }: { id: string; status: string; killSwitch: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const { refresh } = useRefresh();

  const run = async (action: string, body: Record<string, unknown>) => {
    setBusy(action);
    setMessage(null);
    try {
      const res = await api<{ status?: string; error?: string }>('/api/workflows', { method: 'POST', body: { id, ...body } });
      setMessage({ tone: 'ok', text: `exécution : ${res.status ?? 'terminée'}` });
      refresh();
    } catch (err) {
      setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'erreur' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn sm primary" type="button" disabled={busy !== null || killSwitch}
          onClick={() => run('run', { action: 'run' })}>
          {busy === 'run' ? '…' : 'Exécuter'}
        </button>
        <button className="btn sm" type="button" disabled={busy !== null}
          title="Simulation : les approbations sont court-circuitées, l'exécution est étiquetée « simulé »"
          onClick={() => run('simulate', { action: 'run', simulate: true })}>
          {busy === 'simulate' ? '…' : 'Simuler'}
        </button>
        <button className="btn sm ghost" type="button" disabled={busy !== null}
          onClick={() => run('status', { action: 'status', status: status === 'active' ? 'paused' : 'active' })}>
          {status === 'active' ? 'Suspendre' : 'Activer'}
        </button>
      </div>
      {message && <span className={`tag ${message.tone}`} style={{ maxWidth: 280, display: 'block' }}>{message.text}</span>}
    </div>
  );
}

export function RunLog({ log }: { log: Array<{ node: string; status: string; ms: number; detail: string }> }) {
  return (
    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
      {log.map((entry, i) => (
        <div key={`${entry.node}-${i}`} className="row" style={{ gap: 8, fontSize: 11.5 }}>
          <StatusTag status={entry.status === 'ok' ? 'success' : entry.status === 'failed' ? 'failed' : entry.status === 'waiting' ? 'pending' : 'simulated'} />
          <span>{entry.node}</span>
          <span className="dim mono">{entry.ms} ms</span>
          <span className="dim" style={{ flex: 1 }}>{entry.detail}</span>
        </div>
      ))}
    </div>
  );
}
