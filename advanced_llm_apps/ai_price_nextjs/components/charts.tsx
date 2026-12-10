import type { ReactNode } from 'react';

/** Graphique en aire + ligne (SVG pur, aucune dépendance, lisible en SSR). */
export function AreaChart({
  data, height = 180, color = 'var(--accent)', compare, format,
}: {
  data: Array<{ day: string; value: number }>;
  height?: number;
  color?: string;
  compare?: Array<{ day: string; value: number }>;
  format?: (v: number) => string;
}) {
  const w = 760;
  const pad = { top: 10, right: 8, bottom: 22, left: 44 };
  const values = [...data.map((d) => d.value), ...(compare ?? []).map((d) => d.value)];
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const innerW = w - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const x = (i: number, len: number) => pad.left + (len <= 1 ? 0 : (i / (len - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - ((v - min) / (max - min || 1)) * innerH;
  const line = (rows: Array<{ day: string; value: number }>) =>
    rows.map((d, i) => `${i ? 'L' : 'M'}${x(i, rows.length).toFixed(1)},${y(d.value).toFixed(1)}`).join(' ');
  const area = `${line(data)} L${x(data.length - 1, data.length)},${pad.top + innerH} L${pad.left},${pad.top + innerH} Z`;
  const ticks = [0, 0.5, 1].map((f) => min + (max - min) * f);
  const id = `grad-${color.replace(/[^a-z0-9]/gi, '')}-${data.length}`;
  return (
    <svg className="chart" viewBox={`0 0 ${w} ${height}`} role="img" aria-label="série temporelle">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.34" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {ticks.map((t, i) => (
        <g key={i}>
          <line className="grid-line" x1={pad.left} x2={w - pad.right} y1={y(t)} y2={y(t)} />
          <text x={4} y={y(t) + 3}>{format ? format(t) : Math.round(t).toLocaleString('fr-FR')}</text>
        </g>
      ))}
      <path d={area} fill={`url(#${id})`} />
      <path d={line(data)} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      {compare && compare.length > 0 && (
        <path d={line(compare)} fill="none" stroke="var(--txt-3)" strokeWidth="1.4" strokeDasharray="4 4" />
      )}
      {data.length > 1 && (
        <>
          <text x={pad.left} y={height - 4}>{data[0].day.slice(5)}</text>
          <text x={w - pad.right} y={height - 4} textAnchor="end">{data[data.length - 1].day.slice(5)}</text>
        </>
      )}
    </svg>
  );
}

/** Barres horizontales (répartition) avec valeur et part. */
export function BarList({
  rows, unit = 'currency', max,
}: {
  rows: Array<{ label: string; value: number; hint?: string }>;
  unit?: 'currency' | 'int' | 'percent' | 'ratio';
  max?: number;
}) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {rows.map((r) => (
        <div key={r.label}>
          <div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5 }}>
            <span>{r.label}</span>
            <span className="mono dim">{r.hint ?? formatValue(r.value, unit)}</span>
          </div>
          <div className="gauge" style={{ marginTop: 5 }}>
            <i style={{ ['--p' as string]: Math.max(2, (r.value / top) * 100) }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function formatValue(v: number, unit: 'currency' | 'int' | 'percent' | 'ratio') {
  if (unit === 'percent') return `${(Math.round(v * 10) / 10).toLocaleString('fr-FR')} %`;
  if (unit === 'int') return Math.round(v).toLocaleString('fr-FR');
  if (unit === 'ratio') return (Math.round(v * 100) / 100).toLocaleString('fr-FR');
  return `${Math.round(v).toLocaleString('fr-FR')} €`;
}

/** Sparkline compact pour les tuiles KPI. */
export function Spark({ values, color = 'var(--accent)' }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const w = 92;
  const h = 26;
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - ((v - min) / (max - min || 1)) * h}`).join(' ');
  return (
    <svg width={w} height={h} className="chart" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" opacity="0.85" />
    </svg>
  );
}

export function KpiTile({
  label, value, delta, trend, sub, spark, goodUp = true,
}: {
  label: string; value: string; delta: number | null; trend: 'up' | 'down' | 'flat';
  sub?: ReactNode; spark?: number[]; goodUp?: boolean;
}) {
  const cls = trend === 'flat' ? 'flat' : (trend === 'up') === goodUp ? 'up' : 'down';
  return (
    <div className="card kpi">
      <div className="lbl">{label}</div>
      <div className="val">{value}</div>
      <div className={`delta ${cls}`}>
        {delta === null ? <span className="dim">pas de comparatif</span> : (
          <>
            <b>{delta > 0 ? '+' : ''}{delta.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</b>
            <span>vs période précédente</span>
          </>
        )}
      </div>
      {sub && <div className="dim" style={{ fontSize: 11, marginTop: 4 }}>{sub}</div>}
      {spark && <div style={{ marginTop: 6 }}><Spark values={spark} color={cls === 'down' ? 'var(--red)' : 'var(--accent)'} /></div>}
    </div>
  );
}

export function Gauge({ value, label }: { value: number; label?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
        <span className="muted">{label}</span>
        <span className="mono">{Math.round(v)} %</span>
      </div>
      <div className="gauge" style={{ marginTop: 6 }}>
        <i style={{ ['--p' as string]: v, background: v < 50 ? 'linear-gradient(90deg,var(--red),var(--amber))' : undefined }} />
      </div>
    </div>
  );
}
