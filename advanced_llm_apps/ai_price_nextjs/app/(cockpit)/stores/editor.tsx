'use client';

import { useState } from 'react';
import { api, useRefresh } from '@/components/client';

/** Édition du master data magasin : la validation et l'audit sont côté serveur. */
export function StoreEditor({ id, name, status }: { id: string; name: string; status: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(name);
  const [state, setState] = useState(status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { refresh } = useRefresh();

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/stores/${id}`, { method: 'POST', body: { name: value, status: state } });
      setOpen(false);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'erreur');
    } finally {
      setBusy(false);
    }
  };

  if (!open) return <button className="btn sm ghost" type="button" onClick={() => setOpen(true)}>Modifier</button>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 180 }}>
      <input type="text" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Nom du magasin" />
      <select value={state} onChange={(e) => setState(e.target.value)} aria-label="Statut">
        <option value="active">active</option>
        <option value="paused">en pause</option>
        <option value="archived">archivé</option>
      </select>
      {error && <span className="tag err">{error}</span>}
      <div className="row">
        <button className="btn sm primary" type="button" onClick={save} disabled={busy}>{busy ? '…' : 'Enregistrer'}</button>
        <button className="btn sm ghost" type="button" onClick={() => setOpen(false)}>Annuler</button>
      </div>
    </div>
  );
}
