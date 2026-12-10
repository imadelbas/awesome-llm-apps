'use client';

import { useState } from 'react';
import { api, useRefresh } from '@/components/client';

export function ApprovalActions({ id }: { id: string }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { refresh } = useRefresh();

  const decide = async (decision: 'approve' | 'reject' | 'changes') => {
    setBusy(decision);
    setError(null);
    try {
      await api('/api/approvals', { method: 'POST', body: { id, decision, note } });
      setNote('');
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'erreur');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ marginTop: 12 }}>
      <label className="field" style={{ marginBottom: 8 }}>
        Note de décision {note.trim() ? '' : '(obligatoire pour refuser)'}
        <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Motif / consigne" />
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm primary" type="button" disabled={busy !== null} onClick={() => decide('approve')}>
          {busy === 'approve' ? '…' : 'Approuver'}
        </button>
        <button className="btn sm danger" type="button" disabled={busy !== null} onClick={() => decide('reject')}>
          {busy === 'reject' ? '…' : 'Refuser'}
        </button>
        <button className="btn sm" type="button" disabled={busy !== null} onClick={() => decide('changes')}>
          {busy === 'changes' ? '…' : 'Demander des modifications'}
        </button>
        {error && <span className="tag err">{error}</span>}
      </div>
    </div>
  );
}
