'use client';

/**
 * Import de données réelles. Deux temps obligatoires :
 *  1. « Analyser » — le fichier n'écrit rien, on affiche ce qui sera lu, les
 *     colonnes reconnues et les lignes rejetées avec leur motif ;
 *  2. « Importer » — écriture réelle, marquée comme donnée de connecteur.
 * Le magasin cible est choisi explicitement : on n'importe jamais « quelque part ».
 */
import { useState } from 'react';
import { api, useRefresh } from '@/components/client';

type Result = {
  ok: boolean; error?: string; dryRun?: boolean; rows?: number; orders?: number;
  inserted?: number; updated?: number; skipped?: number;
  issues?: Array<{ line: number; message: string }>;
  preview?: Array<Record<string, string>>;
  missing?: string[]; unknown?: string[];
};

export type Store = { id: string; name: string; currency: string };

const ORDER_TEMPLATE = 'Numéro de commande;Date;Total encaissé;SKU;Quantité;Coût unitaire;E-mail client;Canal;Statut\n'
  + '#1001;2026-12-01;129,90;TSHIRT-BIO;2;18,50;client@exemple.fr;Instagram;Payée\n';

export function ImportForm({ stores }: { stores: Store[] }) {
  const [kind, setKind] = useState<'orders' | 'products'>('orders');
  const [storeId, setStoreId] = useState(stores[0]?.id ?? '');
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState<string | undefined>();
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState<'analyze' | 'commit' | null>(null);
  const { refresh } = useRefresh();

  const send = async (commit: boolean) => {
    setBusy(commit ? 'commit' : 'analyze');
    setResult(null);
    try {
      const data = await api<Result>('/api/import', {
        method: 'POST',
        body: { kind, storeId, csv, fileName, commit },
      });
      setResult(data);
      if (commit && data.ok) refresh();
    } catch (err) {
      setResult({ ok: false, error: err instanceof Error ? err.message : 'erreur' });
    } finally {
      setBusy(null);
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      setResult({ ok: false, error: 'fichier trop volumineux (6 Mo maximum)' });
      return;
    }
    setFileName(file.name);
    setCsv(await file.text());
    setResult(null);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="row" style={{ gap: 8 }}>
        <select value={kind} onChange={(e) => { setKind(e.target.value as 'orders' | 'products'); setResult(null); }} style={{ width: 'auto' }} aria-label="Type de données">
          <option value="orders">Commandes (ventes)</option>
          <option value="products">Catalogue produits</option>
        </select>
        <select value={storeId} onChange={(e) => setStoreId(e.target.value)} style={{ width: 'auto' }} aria-label="Magasin cible">
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} style={{ width: 'auto' }} />
      </div>

      <textarea
        value={csv}
        onChange={(e) => { setCsv(e.target.value); setResult(null); }}
        placeholder={kind === 'orders' ? ORDER_TEMPLATE : 'sku;nom;prix;cout;stock\nTSHIRT-BIO;T-shirt bio;49,90;18,50;40'}
        rows={8}
        spellCheck={false}
        style={{ fontFamily: 'var(--mono)', fontSize: 12, padding: 10, width: '100%', resize: 'vertical' }}
      />

      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" disabled={!csv.trim() || busy !== null || !storeId} onClick={() => send(false)}>
          {busy === 'analyze' ? 'analyse…' : '1 · Analyser'}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!csv.trim() || busy !== null || !storeId || !result?.ok || result.dryRun !== true}
          onClick={() => send(true)}
        >
          {busy === 'commit' ? 'import…' : '2 · Importer'}
        </button>
        <button type="button" className="btn ghost" onClick={() => { setCsv(''); setResult(null); setFileName(undefined); }}>
          Vider
        </button>
      </div>

      {result && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {!result.ok && <div className="banner err">{result.error}</div>}
          {result.ok && (
            <>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className="tag info">{result.dryRun ? 'analyse — rien n’a été écrit' : 'import effectué'}</span>
                <span className="tag">{result.rows ?? 0} lignes lues</span>
                <span className="tag ok">{result.dryRun ? `${result.orders ?? 0} commandes valides` : `${result.inserted ?? 0} créées`}</span>
                {!result.dryRun && <span className="tag">{result.updated ?? 0} mises à jour</span>}
                {(result.skipped ?? 0) > 0 && <span className="tag warn">{result.skipped} ignorées</span>}
              </div>
              {result.unknown && result.unknown.length > 0 && (
                <div className="dim" style={{ fontSize: 11 }}>
                  Colonnes ignorées : {result.unknown.join(', ')}
                </div>
              )}
              {result.preview && result.preview.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>{Object.keys(result.preview[0]).map((key) => <th key={key}>{key}</th>)}</tr>
                    </thead>
                    <tbody>
                      {result.preview.map((row, index) => (
                        <tr key={index}>
                          {Object.keys(result.preview![0]).map((key) => <td key={key} className="mono">{row[key]}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {result.issues && result.issues.length > 0 && (
                <details>
                  <summary className="dim" style={{ fontSize: 11.5, cursor: 'pointer' }}>
                    {result.issues.length} ligne(s) ignorée(s) — voir les motifs
                  </summary>
                  <ul className="dim" style={{ fontSize: 11.5, margin: '6px 0 0 16px' }}>
                    {result.issues.map((issue) => <li key={issue.line}>ligne {issue.line} : {issue.message}</li>)}
                  </ul>
                </details>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
