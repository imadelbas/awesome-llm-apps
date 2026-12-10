'use client';

import { useState } from 'react';
import { api, useRefresh } from '@/components/client';

const ACTIONS: Record<string, Array<{ key: string; label: string; variant?: 'primary' | 'danger' | '' }>> = {
  draft: [{ key: 'start', label: 'Démarrer', variant: 'primary' }],
  running: [{ key: 'pause', label: 'Mettre en pause' }, { key: 'cancel', label: 'Annuler', variant: 'danger' }],
  paused: [{ key: 'resume', label: 'Reprendre', variant: 'primary' }, { key: 'cancel', label: 'Annuler', variant: 'danger' }],
  awaiting_approval: [],
  done: [],
  cancelled: [{ key: 'retry', label: 'Relancer', variant: 'primary' }],
};

export function MissionActions({ id, status, killSwitch }: { id: string; status: string; killSwitch: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { refresh } = useRefresh();
  const actions = ACTIONS[status] ?? [];

  const run = async (action: string) => {
    setBusy(action);
    setError(null);
    try {
      await api(`/api/missions/${id}`, { method: 'POST', body: { action } });
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'erreur');
    } finally {
      setBusy(null);
    }
  };

  if (!actions.length) {
    return <div className="dim" style={{ fontSize: 10.5, marginTop: 6 }}>
      {status === 'awaiting_approval' ? 'validation requise dans Approbations' : 'aucune action'}
    </div>;
  }

  return (
    <div style={{ marginTop: 6 }}>
      <div className="row" style={{ gap: 6 }}>
        {actions.map((a) => (
          <button key={a.key} className={`btn sm ${a.variant ?? ''}`} type="button" disabled={busy !== null || (killSwitch && a.key !== 'cancel')}
            onClick={() => run(a.key)}>
            {busy === a.key ? '…' : a.label}
          </button>
        ))}
      </div>
      {error && <span className="tag err" style={{ marginTop: 6, display: 'block' }}>{error}</span>}
    </div>
  );
}

export function MissionForm({ agents, multi }: { agents: Array<{ id: string; name: string }>; multi?: boolean }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', objective: '', priority: 'medium', tokenBudget: 60000 });
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const { refresh } = useRefresh();
  void multi; void agents;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNote(null);
    try {
      const res = await api<{ status: string }>('/api/missions', { method: 'POST', body: form });
      setNote(res.status === 'awaiting_approval' ? 'créée — approbation requise' : 'créée en brouillon');
      setForm({ ...form, title: '', objective: '' });
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'erreur');
    }
  };

  if (!open) return <button className="btn sm primary" type="button" onClick={() => setOpen(true)}>Nouvelle mission</button>;
  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 320 }}>
      <input type="text" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Titre de la mission" required />
      <textarea value={form.objective} onChange={(e) => setForm({ ...form, objective: e.target.value })} placeholder="Objectif détaillé" rows={2} required />
      <div className="row">
        <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} style={{ width: 130 }}>
          <option value="low">basse</option><option value="medium">moyenne</option><option value="high">haute</option>
        </select>
        <input type="text" inputMode="numeric" value={String(form.tokenBudget)}
          onChange={(e) => setForm({ ...form, tokenBudget: Number(e.target.value.replace(/\D/g, '') || 0) })}
          style={{ width: 130 }} aria-label="Budget de tokens" />
        <button className="btn sm primary" type="submit">Créer</button>
      </div>
      {error && <span className="tag err">{error}</span>}
      {note && <span className="tag ok">{note}</span>}
      <div className="dim" style={{ fontSize: 10.5 }}>
        Une mission prioritaire ou au-delà de 100 000 tokens passe en attente d’approbation.
      </div>
    </form>
  );
}
