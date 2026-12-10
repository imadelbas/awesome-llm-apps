'use client';

/**
 * Interactions du cockpit. Toutes les actions appellent l'API HTTP réelle
 * (`/api/**`) puis rafraîchissent les données **du serveur** : aucun état
 * métier n'est recalculé dans le navigateur.
 */
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useState, useTransition, type ReactNode } from 'react';

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export async function api<T = unknown>(path: string, init?: { method?: Method; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `erreur ${res.status}`);
  return data as T;
}

export function useRefresh() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const refresh = useCallback(() => start(() => router.refresh()), [router, start]);
  return { refresh, pending };
}

export function Toast() {
  return null;
}

/** Bouton d'action asynchrone avec retour visuel (succès / erreur réelle). */
export function ActionButton({
  label, onRun, variant = '', size = 'sm', confirmText, disabled, title,
}: {
  label: string;
  onRun: () => Promise<unknown>;
  variant?: 'primary' | 'danger' | 'ghost' | '';
  size?: 'sm' | '';
  confirmText?: string;
  disabled?: boolean;
  title?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const { refresh } = useRefresh();

  const run = async () => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setMessage(null);
    try {
      await onRun();
      setMessage({ tone: 'ok', text: 'OK' });
      refresh();
    } catch (err) {
      setMessage({ tone: 'err', text: err instanceof Error ? err.message : 'erreur' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <button
        type="button"
        className={`btn ${variant} ${size}`}
        onClick={run}
        disabled={busy || disabled}
        title={title}
      >
        {busy ? '…' : label}
      </button>
      {message && (
        <span className={`tag ${message.tone === 'ok' ? 'ok' : 'err'}`} style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {message.text}
        </span>
      )}
    </span>
  );
}

/** Filtres globaux : période, source, magasin — propagés par l'URL. */
export function FilterBar({
  periods, stores, showStore = true,
}: {
  periods: Array<{ key: string; label: string }>;
  stores: Array<{ id: string; name: string }>;
  showStore?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const period = params.get('period') ?? '30d';
  const source = params.get('source') ?? '';
  const store = params.get('stores') ?? '';

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    router.push(`${pathname}?${next.toString()}`);
  };

  return (
    <div className="row" style={{ gap: 8 }}>
      <select value={period} onChange={(e) => update('period', e.target.value)} style={{ width: 'auto' }} aria-label="Période">
        {periods.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
      </select>
      {showStore && stores.length > 0 && (
        <select value={store} onChange={(e) => update('stores', e.target.value)} style={{ width: 'auto' }} aria-label="Magasin">
          <option value="">Tous les magasins</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}
      <select value={source} onChange={(e) => update('source', e.target.value)} style={{ width: 'auto' }} aria-label="Origine des données">
        <option value="">Toutes origines</option>
        <option value="connector">Connecteurs uniquement</option>
        <option value="demo">Démonstration uniquement</option>
      </select>
    </div>
  );
}

/** Bascule production / simulation : cookie côté serveur, rechargement complet. */
export function EnvPill({ env }: { env: 'prod' | 'sim' }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api('/api/me/env', { method: 'POST', body: { env: env === 'prod' ? 'sim' : 'prod' } });
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" className={`env-pill ${env} ${busy ? 'busy' : ''}`} onClick={toggle}
      title="Basculer production / simulation — jamais de mélange entre les deux">
      <span className="dot" />
      {env === 'prod' ? 'Production' : 'Simulation'}
    </button>
  );
}

export function KillSwitchButton({ active, canUse }: { active: boolean; canUse: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { refresh } = useRefresh();

  const submit = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/kill-switch', { method: 'POST', body: { on, reason, confirm } });
      setOpen(false);
      setReason('');
      setConfirm('');
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'erreur');
    } finally {
      setBusy(false);
    }
  };

  if (!canUse) return null;

  return (
    <>
      <button type="button" className={`btn sm ${active ? 'primary' : 'danger'}`} onClick={() => setOpen(true)}
        title="Suspend toutes les exécutions d’agents et de workflows">
        {active ? 'Kill switch actif' : 'Kill switch'}
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          style={{ position: 'fixed', inset: 0, background: 'rgba(3,6,10,.72)', display: 'grid', placeItems: 'center', zIndex: 80 }}
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
        >
          <div className="card" style={{ width: 'min(480px,92vw)' }}>
            <h3 style={{ marginTop: 0 }}>{active ? 'Désactiver le kill switch' : 'Activer le kill switch'}</h3>
            <p className="dim" style={{ fontSize: 12.5 }}>
              {active
                ? 'Les exécutions d’agents et de workflows pourront reprendre.'
                : 'Toute exécution d’agent et de workflow est immédiatement refusée côté serveur (HTTP 423).'}
            </p>
            <label className="field" style={{ marginBottom: 10 }}>
              Motif (journalisé dans l’audit)
              <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Incident fournisseur, campagne à risque…" />
            </label>
            {!active && (
              <label className="field" style={{ marginBottom: 10 }}>
                Tapez ARRÊTER pour confirmer
                <input type="text" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="ARRÊTER" />
              </label>
            )}
            {error && <div className="banner err" style={{ marginBottom: 10 }}>{error}</div>}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn ghost" type="button" onClick={() => setOpen(false)}>Annuler</button>
              <button className={`btn ${active ? 'primary' : 'danger'}`} type="button" disabled={busy}
                onClick={() => submit(!active)}>
                {busy ? '…' : active ? 'Réactiver les exécutions' : 'Arrêter les exécutions'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Assistant IA : la réponse affichée vient du serveur, avec ses sources. */
export function CommandBar({ suggestions }: { suggestions: string[] }) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<{ answer: string; sources: Array<{ label: string; value: unknown }>; guardrail: string; intent: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = async (q: string) => {
    if (!q.trim()) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const data = await api<{ answer: string; sources: Array<{ label: string; value: unknown }>; guardrail: string; intent: string }>(
        '/api/analyst', { method: 'POST', body: { question: q } });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'erreur');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cmdbar">
      <div className="cmd-sugg">
        {suggestions.map((s) => (
          <button key={s} type="button" className="chip" onClick={() => { setQuestion(s); void ask(s); }}>{s}</button>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void ask(question); }}>
        <span className="mono" style={{ color: 'var(--accent)' }}>✦</span>
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Demandez à l’analyste IA…"
          autoComplete="off" aria-label="Question à l’analyste IA" />
        <button className="btn primary sm" type="submit" disabled={busy}>{busy ? '…' : 'Analyser'}</button>
      </form>
      {(result || error) && (
        <div className="cmd-results">
          {error && <div className="banner err">{error}</div>}
          {result && (
            <>
              <div className="ans">{result.answer}</div>
              <div className="src">
                Sources ({result.sources.length}) : {result.sources.map((s) => s.label).join(' · ')}
              </div>
              <div className="dim" style={{ fontSize: 10.5, marginTop: 6 }}>
                {result.guardrail} · intention détectée : {result.intent}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function Tabs({ items, active }: { items: Array<{ href: string; label: string }>; active: string }) {
  const router = useRouter();
  return (
    <div className="tabs">
      {items.map((t) => (
        <a key={t.href} className={active === t.href ? 'active' : ''} onClick={() => router.push(t.href)}>{t.label}</a>
      ))}
    </div>
  );
}

export function ClientNote({ children }: { children: ReactNode }) {
  return <span className="dim" style={{ fontSize: 11 }}>{children}</span>;
}
