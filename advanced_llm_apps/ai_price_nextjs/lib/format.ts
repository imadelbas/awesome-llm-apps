/** Formatage localisé unique — tout montant affiché passe par ici. */
export const eur = (v: number, unit: 'currency' | 'percent' | 'int' | 'ratio' = 'currency') => {
  if (unit === 'percent') return `${(Math.round(v * 10) / 10).toLocaleString('fr-FR')} %`;
  if (unit === 'int') return Math.round(v).toLocaleString('fr-FR');
  if (unit === 'ratio') return (Math.round(v * 100) / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  return `${Math.round(v).toLocaleString('fr-FR')} €`;
};

export const money = (v: number, digits = 0) =>
  `${Number(v).toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })} €`;

export const num = (v: number) => Math.round(v).toLocaleString('fr-FR');

export const pct = (v: number, digits = 1) =>
  `${Number(v).toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`;

export const dateFr = (iso: string | Date | null | undefined) => {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
};

export const dateTimeFr = (iso: string | Date | null | undefined) => {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export const relative = (iso: string | null | undefined) => {
  if (!iso) return 'jamais';
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return '—';
  const min = Math.round(ms / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
};

/** Les montants « indisponibles » ne sont jamais extrapolés : on l'écrit. */
export const UNAVAILABLE = 'indisponible';
