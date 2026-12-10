'use client';

import { useState } from 'react';
import { api, useRefresh } from '@/components/client';

type Field = { name: string; label: string; secret?: boolean; required?: boolean; placeholder?: string; help?: string };

export function IntegrationActions({
  id, kind, configured, syncable,
}: { id: string; kind: string; configured: boolean; syncable: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const { refresh } = useRefresh();

  const run = async (action: 'test' | 'sync') => {
    setBusy(action);
    setResult(null);
    try {
      const data = await api<{ ok?: boolean; message?: string; error?: string; counts?: Record<string, number> }>(
        '/api/integrations', { method: 'POST', body: { action, id } });
      if (action === 'test') {
        setResult({ tone: data.ok ? 'ok' : 'err', text: data.message ?? (data.ok ? 'connexion établie' : 'échec') });
      } else if (data.ok === false) {
        setResult({ tone: 'err', text: data.error ?? 'échec de synchronisation' });
      } else {
        const counts = data.counts ?? {};
        const total = Object.values(counts).reduce((a, b) => a + b, 0);
        setResult({ tone: 'ok', text: `synchronisé · ${total} lignes` });
      }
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
        <button className="btn sm" type="button" disabled={!configured || busy !== null} onClick={() => run('test')}>
          {busy === 'test' ? '…' : 'Tester'}
        </button>
        {syncable && (
          <button className="btn sm primary" type="button" disabled={!configured || busy !== null} onClick={() => run('sync')}>
            {busy === 'sync' ? '…' : 'Synchroniser'}
          </button>
        )}
      </div>
      {!configured && <span className="dim" style={{ fontSize: 10.5 }}>configurez les credentials</span>}
      {result && <span className={`tag ${result.tone}`} style={{ maxWidth: 240, display: 'block' }}>{result.text}</span>}
      <span className="dim mono" style={{ fontSize: 9.5 }}>{kind}</span>
    </div>
  );
}

export function SyncAllButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const { refresh } = useRefresh();
  const run = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const data = await api<{ results: Array<{ ok?: boolean; name: string; error?: string }> ; count: number }>(
        '/api/integrations', { method: 'POST', body: { action: 'sync_all' } });
      const failed = data.results.filter((r) => r.ok === false);
      setMessage(failed.length
        ? { tone: 'err', text: `${data.count - failed.length}/${data.count} réussies` }
        : { tone: 'ok', text: `${data.count} synchronisées` });
      refresh();
    } catch (err) {
      setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'erreur' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <button className="btn primary sm" type="button" onClick={run} disabled={busy}>
        {busy ? 'Synchronisation…' : 'Tout synchroniser'}
      </button>
      {message && <span className={`tag ${message.tone}`}>{message.text}</span>}
    </div>
  );
}

export function CredentialsForm({
  catalog,
}: { catalog: Array<{ kind: string; label: string; fields: Field[] }> }) {
  const [kind, setKind] = useState(catalog.find((c) => c.kind === 'shopify')?.kind ?? catalog[0]?.kind ?? '');
  const [name, setName] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const { refresh } = useRefresh();
  const entry = catalog.find((c) => c.kind === kind);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const config: Record<string, string> = {};
    const secrets: Record<string, string> = {};
    for (const f of entry?.fields ?? []) {
      const v = values[f.name]?.trim();
      if (!v) continue;
      if (f.secret) secrets[f.name] = v;
      else config[f.name] = v;
    }
    try {
      await api('/api/integrations', { method: 'POST', body: { action: 'save', kind, name: name || entry?.label, config, secrets } });
      setValues({});
      setName('');
      setMessage({ tone: 'ok', text: 'enregistré et chiffré' });
      refresh();
    } catch (err) {
      setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'erreur' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <label className="field">Type de connecteur
        <select value={kind} onChange={(e) => { setKind(e.target.value); setValues({}); }}>
          {catalog.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
        </select>
      </label>
      <label className="field">Nom de l’intégration
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={entry?.label} />
      </label>
      {(entry?.fields ?? []).map((f) => (
        <label className="field" key={f.name}>
          {f.label}{f.secret ? ' (secret)' : ''}{f.required ? ' *' : ''}
          <input type={f.secret ? 'password' : 'text'} value={values[f.name] ?? ''}
            placeholder={f.placeholder} autoComplete="off"
            onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
          {f.help && <span className="dim" style={{ fontSize: 10.5 }}>{f.help}</span>}
        </label>
      ))}
      {message && <span className={`tag ${message.tone}`}>{message.text}</span>}
      <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer les credentials'}</button>
      <div className="dim" style={{ fontSize: 10.5 }}>
        Les secrets sont chiffrés en AES-256-GCM avant écriture et ne sont jamais renvoyés au navigateur.
        Seuls les champs publics sont conservés en clair dans la configuration.
      </div>
    </form>
  );
}
