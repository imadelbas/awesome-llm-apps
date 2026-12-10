'use client';

import { useState } from 'react';
import { api, useRefresh } from '@/components/client';

const NEXT: Record<string, string> = { todo: 'doing', doing: 'review', review: 'done' };

export function TaskActions({ id, status }: { id: string; status: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { refresh } = useRefresh();
  const next = NEXT[status];
  if (!next) return null;
  const move = async () => {
    setBusy(true);
    try {
      await api('/api/operations', { method: 'POST', body: { kind: 'task.status', id, status: next } });
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'erreur');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row" style={{ marginTop: 6 }}>
      <button className="btn sm ghost" type="button" onClick={move} disabled={busy}>{busy ? '…' : `→ ${next}`}</button>
      {error && <span className="tag err">{error}</span>}
    </div>
  );
}

export function TaskForm() {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('normal');
  const [error, setError] = useState<string | null>(null);
  const { refresh } = useRefresh();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/operations', { method: 'POST', body: { title, priority } });
      setTitle('');
      setOpen(false);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'erreur');
    }
  };

  if (!open) return <button className="btn sm primary" type="button" onClick={() => setOpen(true)}>Nouvelle tâche</button>;
  return (
    <form onSubmit={submit} className="row" style={{ gap: 6 }}>
      <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Intitulé" style={{ width: 200 }} required />
      <select value={priority} onChange={(e) => setPriority(e.target.value)} style={{ width: 110 }}>
        <option value="low">basse</option><option value="normal">normale</option><option value="high">haute</option>
      </select>
      <button className="btn sm primary" type="submit">Créer</button>
      {error && <span className="tag err">{error}</span>}
    </form>
  );
}
