'use client';

import { useState } from 'react';
import { api, useRefresh } from '@/components/client';

export function AgentActions({ id, status, killSwitch }: { id: string; status: string; killSwitch: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const { refresh } = useRefresh();

  const call = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setResult(null);
    try {
      await fn();
      setResult({ tone: 'ok', text: 'fait' });
      refresh();
    } catch (err) {
      setResult({ tone: 'err', text: err instanceof Error ? err.message : 'erreur' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn sm primary" type="button" disabled={busy !== null || killSwitch}
          title={killSwitch ? 'Kill switch actif' : undefined}
          onClick={() => call('run', () => api(`/api/agents/${id}`, { method: 'POST', body: { action: 'run' } }))}>
          {busy === 'run' ? '…' : 'Exécuter'}
        </button>
        <button className="btn sm" type="button" disabled={busy !== null}
          onClick={() => call('status', () => api(`/api/agents/${id}`, { method: 'POST', body: { status: status === 'active' ? 'paused' : 'active' } }))}>
          {status === 'active' ? 'Mettre en pause' : 'Activer'}
        </button>
        <button className="btn sm danger" type="button" disabled={busy !== null}
          onClick={() => {
            if (!window.confirm('Supprimer cet agent et son historique d’exécutions ?')) return;
            void call('delete', () => api(`/api/agents/${id}`, { method: 'DELETE' }));
          }}>
          Supprimer
        </button>
      </div>
      {result && <span className={`tag ${result.tone}`} style={{ display: 'block', maxWidth: 260 }}>{result.text}</span>}
    </div>
  );
}

export function AgentForm() {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', role: '', layer: 'v1', systemPrompt: 'Tu es un agent AiPrice.', model: 'gpt-4.1-mini' });
  const [error, setError] = useState<string | null>(null);
  const { refresh } = useRefresh();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/agents', { method: 'POST', body: form });
      setOpen(false);
      setForm({ ...form, name: '', role: '' });
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'erreur');
    }
  };

  if (!open) return <button className="btn sm primary" type="button" onClick={() => setOpen(true)}>Nouvel agent</button>;
  return (
    <form onSubmit={submit} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <input type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nom" style={{ width: 150 }} required />
      <input type="text" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} placeholder="Rôle" style={{ width: 170 }} required />
      <select value={form.layer} onChange={(e) => setForm({ ...form, layer: e.target.value })} style={{ width: 90 }}>
        <option value="v1">v1</option><option value="v2">v2</option>
      </select>
      <button className="btn sm primary" type="submit">Créer (en pause)</button>
      {error && <span className="tag err">{error}</span>}
    </form>
  );
}
