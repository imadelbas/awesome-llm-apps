'use client';

/**
 * Éditeur de l'espace de travail : nom d'entreprise, coûts fixes, trésorerie,
 * objectifs et sélection des KPI affichés. Chaque modification est enregistrée
 * côté serveur (`PATCH /api/workspace`) puis la page est re-rendue à partir des
 * données serveur — aucun calcul métier dans le navigateur.
 */
import { useState } from 'react';
import { api, useRefresh } from '@/components/client';

type Workspace = {
  name: string; currency: string; monthlyFixedCosts: number; targetMarginPct: number;
  targetRoas: number; cashBalance: number;
};
type Pref = { key: string; target: number | null };
type LibraryItem = { key: string; label: string; unit: string; hint: string };

export function WorkspaceEditor({
  workspace, prefs, library, canEdit,
}: {
  workspace: Workspace; prefs: Pref[]; library: LibraryItem[]; canEdit: boolean;
}) {
  const [form, setForm] = useState({
    name: workspace.name,
    monthlyFixedCosts: String(workspace.monthlyFixedCosts),
    cashBalance: String(workspace.cashBalance),
    targetMarginPct: String(workspace.targetMarginPct),
    targetRoas: String(workspace.targetRoas),
  });
  const [selected, setSelected] = useState<string[]>(prefs.map((p) => p.key));
  const [status, setStatus] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { refresh } = useRefresh();

  const save = async () => {
    setBusy(true);
    setStatus(null);
    try {
      await api('/api/workspace', {
        method: 'PATCH',
        body: {
          workspace: {
            name: form.name.trim() || 'Mon entreprise',
            monthlyFixedCosts: Number(form.monthlyFixedCosts.replace(',', '.')) || 0,
            cashBalance: Number(form.cashBalance.replace(',', '.')) || 0,
            targetMarginPct: Number(form.targetMarginPct.replace(',', '.')) || 0,
            targetRoas: Number(form.targetRoas.replace(',', '.')) || 0,
          },
          kpis: selected.map((key) => ({ key, target: prefs.find((p) => p.key === key)?.target ?? null })),
        },
      });
      setStatus({ tone: 'ok', text: 'enregistré' });
      refresh();
    } catch (err) {
      setStatus({ tone: 'err', text: err instanceof Error ? err.message : 'erreur' });
    } finally {
      setBusy(false);
    }
  };

  const toggle = (key: string) => {
    setSelected((current) => current.includes(key)
      ? (current.length > 1 ? current.filter((k) => k !== key) : current)
      : (current.length < 6 ? [...current, key] : current));
  };

  const move = (key: string, delta: number) => {
    setSelected((current) => {
      const index = current.indexOf(key);
      const next = [...current];
      const target = index + delta;
      if (index < 0 || target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const field = (label: string, key: keyof typeof form, help?: string, suffix?: string) => (
    <label style={{ display: 'block' }}>
      <span className="dim" style={{ fontSize: 11.5, display: 'block', marginBottom: 4 }}>{label}</span>
      <div className="row" style={{ gap: 6 }}>
        <input
          value={form[key]}
          disabled={!canEdit}
          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          inputMode={key === 'name' ? undefined : 'decimal'}
          style={{ flex: 1 }}
        />
        {suffix && <span className="dim mono" style={{ fontSize: 11 }}>{suffix}</span>}
      </div>
      {help && <span className="dim" style={{ fontSize: 10.5 }}>{help}</span>}
    </label>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {!canEdit && (
        <div className="banner">
          Consultation seule : votre rôle ne permet pas de modifier les paramètres de l’entreprise.
        </div>
      )}
      <label style={{ display: 'block' }}>
        <span className="dim" style={{ fontSize: 11.5, display: 'block', marginBottom: 4 }}>Nom de l’entreprise</span>
        <input value={form.name} disabled={!canEdit} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>

      <div className="grid g2" style={{ gap: 10 }}>
        {field('Coûts fixes mensuels', 'monthlyFixedCosts', 'loyer, salaires, outils — hors publicité', '€/mois')}
        {field('Trésorerie disponible', 'cashBalance', 'sert au calcul du runway', '€')}
        {field('Objectif de marge', 'targetMarginPct', 'seuil d’alerte du cockpit', '%')}
        {field('Objectif de ROAS', 'targetRoas', 'comparé au ROAS réel', '×')}
      </div>

      <div>
        <div className="dim" style={{ fontSize: 11.5, marginBottom: 6 }}>
          KPI affichés en haut du cockpit ({selected.length}/6) — cliquez pour ajouter ou retirer
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {selected.map((key, index) => {
            const item = library.find((l) => l.key === key);
            if (!item) return null;
            return (
              <div key={key} className="ls-row" style={{ gap: 8 }}>
                <span className="mono dim" style={{ width: 18 }}>{index + 1}</span>
                <b style={{ fontSize: 12.5 }}>{item.label}</b>
                <span className="spacer" />
                <button type="button" className="btn sm ghost" disabled={!canEdit || index === 0} onClick={() => move(key, -1)} aria-label="monter">↑</button>
                <button type="button" className="btn sm ghost" disabled={!canEdit || index === selected.length - 1} onClick={() => move(key, 1)} aria-label="descendre">↓</button>
                <button type="button" className="btn sm ghost" disabled={!canEdit || selected.length === 1} onClick={() => toggle(key)} aria-label="retirer">✕</button>
              </div>
            );
          })}
        </div>
        <div className="hr" />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {library.filter((l) => !selected.includes(l.key)).map((item) => (
            <button
              key={item.key}
              type="button"
              className="btn sm"
              disabled={!canEdit || selected.length >= 6}
              title={item.hint}
              onClick={() => toggle(item.key)}
            >
              + {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="row" style={{ gap: 10 }}>
        <button type="button" className="btn primary" disabled={!canEdit || busy} onClick={save}>
          {busy ? 'enregistrement…' : 'Enregistrer'}
        </button>
        {status && <span className={`tag ${status.tone}`}>{status.text}</span>}
      </div>
    </div>
  );
}
