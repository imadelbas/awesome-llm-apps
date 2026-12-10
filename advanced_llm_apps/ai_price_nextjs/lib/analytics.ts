/**
 * Moteur analytique AiPrice — source unique de vérité des KPI.
 *
 * Règles :
 *  1. Les formules sont déclarées **une seule fois** (NET_REVENUE, GROSS_PROFIT)
 *     et réutilisées par le dashboard, l'analytique, le P&L, les rapports et
 *     l'assistant IA. Un chiffre ne peut pas diverger entre deux écrans.
 *  2. Toute requête filtre sur `env` : production et simulation ne peuvent pas
 *     s'agréger ensemble, même par erreur.
 *  3. Les noms de colonnes injectés (`ADD` de dimension) proviennent de listes
 *     blanches ; les valeurs passent toujours par des paramètres `$n`.
 */
import { getDb } from './db';

/** Origine des données : 'all' (démo + connecteurs) ou 'connector' uniquement. */
/** Origine des faits : tout, uniquement les connecteurs, uniquement la démo. */
export type Source = 'all' | 'connector' | 'demo';
export const NET_REVENUE = '(o.gross - o.discount - o.refunds)';
export const GROSS_PROFIT = `(${NET_REVENUE} - o.cogs)`;

export const PERIODS: Record<string, { label: string; days: number }> = {
  today: { label: "Aujourd'hui", days: 1 },
  yesterday: { label: 'Hier (T-1)', days: 1 },
  '7d': { label: '7 derniers jours', days: 7 },
  '30d': { label: '30 derniers jours', days: 30 },
  mtd: { label: 'Mois en cours', days: 0 },
  '90d': { label: '90 derniers jours', days: 90 },
};

export interface Filters {
  env: 'prod' | 'sim';
  period?: string;
  start?: string;
  end?: string;
  stores?: string[];
  channels?: string[];
  platforms?: string[];
  /** Filtre d'origine : par défaut toutes les sources sont agrégées. */
  source?: Source;
}

export interface PeriodRange {
  start: string;
  end: string;
  prevStart: string;
  prevEnd: string;
  label: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function resolvePeriod(f: Filters, today = new Date()): PeriodRange {
  const base = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  if (f.start && f.end) {
    const start = new Date(f.start + 'T00:00:00Z');
    const end = new Date(f.end + 'T00:00:00Z');
    const span = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
    const prevEnd = new Date(start.getTime() - 86400000);
    const prevStart = new Date(prevEnd.getTime() - (span - 1) * 86400000);
    return { start: iso(start), end: iso(end), prevStart: iso(prevStart), prevEnd: iso(prevEnd), label: `${iso(start)} → ${iso(end)}` };
  }
  const key = f.period ?? '30d';
  let start: Date;
  let end = base;
  if (key === 'today') start = base;
  else if (key === 'yesterday') { start = new Date(base.getTime() - 86400000); end = start; }
  else if (key === 'mtd') start = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), 1));
  else {
    const days = PERIODS[key]?.days ?? 30;
    start = new Date(base.getTime() - (days - 1) * 86400000);
  }
  const span = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  const prevEnd = new Date(start.getTime() - 86400000);
  const prevStart = new Date(prevEnd.getTime() - (span - 1) * 86400000);
  return {
    start: iso(start), end: iso(end), prevStart: iso(prevStart), prevEnd: iso(prevEnd),
    label: PERIODS[key]?.label ?? '30 derniers jours',
  };
}

/** Clause WHERE partagée par toutes les requêtes de ventes. */
export function whereSales(f: Filters, start: string, end: string, alias = 'o'): { sql: string; params: unknown[] } {
  const params: unknown[] = [f.env, start, end];
  const clauses = [`${alias}.env = $1`, `${alias}.created_at >= $2::date`, `${alias}.created_at < ($3::date + interval '1 day')`];
  // Les commandes annulées ne sont jamais comptées dans un chiffre d'affaires.
  clauses.push(`${alias}.status <> 'cancelled'`);
  if (f.stores?.length) { params.push(f.stores); clauses.push(`${alias}.store_id = ANY($${params.length}::text[])`); }
  if (f.channels?.length) { params.push(f.channels); clauses.push(`${alias}.channel = ANY($${params.length}::text[])`); }
  if (f.source === 'connector' || f.source === 'demo') {
    params.push(f.source);
    clauses.push(`${alias}.source = $${params.length}`);
  }
  return { sql: clauses.join(' AND '), params };
}

function whereAds(f: Filters, start: string, end: string, alias = 'm'): { sql: string; params: unknown[] } {
  const params: unknown[] = [f.env, start, end];
  const clauses = [`${alias}.env = $1`, `${alias}.day >= $2::date`, `${alias}.day <= $3::date`];
  if (f.stores?.length) {
    params.push(f.stores);
    clauses.push(`m.campaign_id IN (SELECT c.id FROM ad_campaigns c JOIN ad_accounts a ON a.id = c.ad_account_id WHERE a.store_id = ANY($${params.length}::text[]))`);
  }
  if (f.platforms?.length) {
    params.push(f.platforms);
    clauses.push(`m.campaign_id IN (SELECT c.id FROM ad_campaigns c JOIN ad_accounts a ON a.id = c.ad_account_id WHERE a.platform = ANY($${params.length}::text[]))`);
  }
  if (f.source === 'connector' || f.source === 'demo') {
    params.push(f.source);
    clauses.push(`${alias}.source = $${params.length}`);
  }
  return { sql: clauses.join(' AND '), params };
}

export interface Totals {
  revenueGross: number; revenueNet: number; discounts: number; refunds: number; shipping: number;
  tax: number; cogs: number; grossProfit: number; marginPct: number; orders: number; aov: number;
  adSpend: number; adRevenue: number; roas: number; mer: number; cac: number; newCustomers: number;
  impressions: number; clicks: number; ctr: number; cpc: number; cpm: number; conversions: number;
  conversionRate: number; returnRate: number; breakeven: number | null;
}

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

export async function totals(f: Filters, start: string, end: string): Promise<Totals> {
  const db = await getDb();
  const w = whereSales(f, start, end);
  const sales = await db.one<Record<string, unknown>>(
    `SELECT COALESCE(SUM(o.gross),0) AS gross, COALESCE(SUM(o.discount),0) AS discount,
            COALESCE(SUM(o.refunds),0) AS refunds, COALESCE(SUM(o.shipping),0) AS shipping,
            COALESCE(SUM(o.tax),0) AS tax, COALESCE(SUM(o.cogs),0) AS cogs,
            COUNT(*)::int AS orders
       FROM orders o WHERE ${w.sql}`, w.params);

  const newCustomers = await db.one<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM (
       SELECT o.customer_id, MIN(o.created_at) AS first_at
         FROM orders o WHERE ${w.sql} GROUP BY o.customer_id
     ) t WHERE t.first_at >= $${w.params.length + 1}::date AND t.first_at < ($${w.params.length + 2}::date + interval '1 day')`,
    [...w.params, start, end]);

  const aw = whereAds(f, start, end);
  const ads = await db.one<Record<string, unknown>>(
    `SELECT COALESCE(SUM(m.spend),0) AS spend, COALESCE(SUM(m.revenue),0) AS revenue,
            COALESCE(SUM(m.clicks),0) AS clicks, COALESCE(SUM(m.impressions),0) AS impressions,
            COALESCE(SUM(m.conversions),0) AS conversions
       FROM ad_metrics m WHERE ${aw.sql}`, aw.params);

  const gross = n(sales?.gross);
  const net = gross - n(sales?.discount) - n(sales?.refunds);
  const cogs = n(sales?.cogs);
  const profit = net - cogs;
  const spend = n(ads?.spend);
  const revenue = n(ads?.revenue);
  const clicks = n(ads?.clicks);
  const impressions = n(ads?.impressions);
  const conversions = n(ads?.conversions);
  const orders = n(sales?.orders);
  const nc = n(newCustomers?.n);
  const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    revenueGross: round(gross), revenueNet: round(net), discounts: round(n(sales?.discount)),
    refunds: round(n(sales?.refunds)), shipping: round(n(sales?.shipping)), tax: round(n(sales?.tax)),
    cogs: round(cogs), grossProfit: round(profit), marginPct: net ? round((profit / net) * 100, 1) : 0,
    orders, aov: orders ? round(net / orders) : 0,
    adSpend: round(spend), adRevenue: round(revenue), roas: spend ? round(revenue / spend) : 0,
    mer: spend ? round(net / spend) : 0, cac: nc ? round(spend / nc) : 0, newCustomers: nc,
    impressions, clicks, ctr: impressions ? round((clicks / impressions) * 100) : 0,
    cpc: clicks ? round(spend / clicks) : 0, cpm: impressions ? round((spend / impressions) * 1000) : 0,
    conversions, conversionRate: clicks ? round((conversions / clicks) * 100) : 0,
    returnRate: gross ? round((n(sales?.refunds) / gross) * 100) : 0,
    breakeven: net && profit > 0 ? round(spend / (profit / net)) : null,
  };
}

export const KPI_DEFS: Array<{ key: keyof Totals; label: string; unit: 'currency' | 'percent' | 'int' | 'ratio'; goodUp: boolean }> = [
  { key: 'revenueNet', label: 'CA net', unit: 'currency', goodUp: true },
  { key: 'grossProfit', label: 'Marge brute', unit: 'currency', goodUp: true },
  { key: 'marginPct', label: 'Marge %', unit: 'percent', goodUp: true },
  { key: 'orders', label: 'Commandes', unit: 'int', goodUp: true },
  { key: 'aov', label: 'Panier moyen', unit: 'currency', goodUp: true },
  { key: 'adSpend', label: 'Dépense publicitaire', unit: 'currency', goodUp: false },
  { key: 'roas', label: 'ROAS mélangé', unit: 'ratio', goodUp: true },
  { key: 'mer', label: 'MER', unit: 'ratio', goodUp: true },
  { key: 'cac', label: 'CAC', unit: 'currency', goodUp: false },
  { key: 'newCustomers', label: 'Nouveaux clients', unit: 'int', goodUp: true },
  { key: 'ctr', label: 'CTR moyen', unit: 'percent', goodUp: true },
  { key: 'conversionRate', label: 'Taux de conversion', unit: 'percent', goodUp: true },
  { key: 'returnRate', label: 'Taux de retour', unit: 'percent', goodUp: false },
];

export interface Kpi {
  key: string; label: string; value: number; prev: number; deltaPct: number | null;
  unit: string; trend: 'up' | 'down' | 'flat';
}

export async function kpis(f: Filters): Promise<{ items: Kpi[]; raw: Totals; prev: Totals; period: PeriodRange }> {
  const p = resolvePeriod(f);
  const [raw, prev] = await Promise.all([totals(f, p.start, p.end), totals(f, p.prevStart, p.prevEnd)]);
  const items: Kpi[] = KPI_DEFS.map((def) => {
    const value = raw[def.key] as number;
    const previous = prev[def.key] as number;
    const deltaPct = previous ? Math.round(((value - previous) / previous) * 1000) / 10 : null;
    let trend: Kpi['trend'] = 'flat';
    if (deltaPct !== null && Math.abs(deltaPct) > 0.5) {
      trend = deltaPct > 0 ? 'up' : 'down';
      if (!def.goodUp) trend = trend === 'up' ? 'down' : 'up';
    }
    return { key: def.key as string, label: def.label, value, prev: previous, deltaPct, unit: def.unit, trend };
  });
  return { items, raw, prev, period: p };
}

export type Dim = 'store' | 'brand' | 'channel' | 'product' | 'platform';

/** Rubriques contrôlées : aucune entrée utilisateur n'entre dans le SQL. */
export const DIMENSIONS: Record<Dim, { select: string; join: string; label: string; group: string; sales: boolean }> = {
  store: { select: 'o.store_id', label: 's.name', join: 'JOIN stores s ON s.id = o.store_id', group: 'o.store_id, s.name', sales: true },
  brand: { select: 's.brand_id', label: 'b.name', join: 'JOIN stores s ON s.id = o.store_id JOIN brands b ON b.id = s.brand_id', group: 's.brand_id, b.name', sales: true },
  channel: { select: 'o.channel', label: 'o.channel', join: '', group: 'o.channel', sales: true },
  product: { select: 'i.product_id', label: 'p.name', join: 'JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id', group: 'i.product_id, p.name', sales: true },
  platform: { select: 'a.platform', label: 'a.platform', join: '', group: 'a.platform', sales: false },
};

export interface BreakdownRow {
  key: string; label: string; revenue: number; profit: number; marginPct: number; orders: number;
  units: number | null; sharePct: number; spend?: number; roas?: number;
}

export async function breakdown(f: Filters, dim: Dim, limit = 50): Promise<BreakdownRow[]> {
  const db = await getDb();
  const p = resolvePeriod(f);
  const d = DIMENSIONS[dim];
  if (!d.sales) {
    const rows = await adsBreakdown(f, 'platform');
    return rows.map((r) => ({ key: r.key, label: r.label, revenue: r.revenue, profit: r.revenue - (r.spend ?? 0), marginPct: r.revenue ? Math.round(((r.revenue - (r.spend ?? 0)) / r.revenue) * 1000) / 10 : 0, orders: r.conversions ?? 0, units: null, sharePct: 0, spend: r.spend, roas: r.roas }));
  }
  const w = whereSales(f, p.start, p.end);
  const unitsExpr = dim === 'product' ? 'SUM(i.qty)::int' : 'NULL::int';
  const revenueExpr = dim === 'product' ? 'SUM(i.qty * i.unit_price)' : `SUM(${NET_REVENUE})`;
  const costExpr = dim === 'product' ? 'SUM(i.qty * i.unit_cost)' : 'SUM(o.cogs)';
  const rows = await db.query<Record<string, unknown>>(
    `SELECT ${d.select} AS key, ${d.label} AS label,
            ${revenueExpr} AS revenue, ${costExpr} AS cogs,
            COUNT(DISTINCT o.id)::int AS orders, ${unitsExpr} AS units
       FROM orders o ${d.join}
      WHERE ${w.sql}
      GROUP BY ${d.group}
      ORDER BY revenue DESC
      LIMIT ${Math.max(1, Math.min(200, limit))}`, w.params);
  const total = rows.reduce((acc, r) => acc + n(r.revenue), 0) || 1;
  return rows.map((r) => {
    const revenue = n(r.revenue);
    const profit = revenue - n(r.cogs);
    return {
      key: String(r.key), label: String(r.label ?? r.key), revenue: round2(revenue), profit: round2(profit),
      marginPct: revenue ? round2((profit / revenue) * 100, 1) : 0, orders: n(r.orders),
      units: r.units === null ? null : n(r.units), sharePct: round2((revenue / total) * 100, 1),
    };
  });
}

export interface AdsRow {
  key: string; label: string; spend: number; revenue: number; roas: number; clicks: number;
  impressions: number; ctr: number; cpc: number; cpm: number; conversions: number; cpa: number;
}

const PLATFORM_LABEL: Record<string, string> = { meta: 'Meta Ads', tiktok: 'TikTok Ads', google: 'Google Ads', shopify: 'Shopify' };

export async function adsBreakdown(f: Filters, dim: 'platform' | 'campaign' = 'platform'): Promise<AdsRow[]> {
  const db = await getDb();
  const p = resolvePeriod(f);
  const w = whereAds(f, p.start, p.end);
  const group = dim === 'campaign' ? 'c.id, c.name, a.platform' : 'a.platform';
  const select = dim === 'campaign' ? 'c.id AS key, c.name AS label' : 'a.platform AS key, a.platform AS label';
  const rows = await db.query<Record<string, unknown>>(
    `SELECT ${select}, SUM(m.spend) AS spend, SUM(m.revenue) AS revenue, SUM(m.clicks)::int AS clicks,
            SUM(m.impressions)::bigint AS impressions, SUM(m.conversions)::int AS conversions
       FROM ad_metrics m
       JOIN ad_campaigns c ON c.id = m.campaign_id
       JOIN ad_accounts a ON a.id = c.ad_account_id
      WHERE ${w.sql}
      GROUP BY ${group}
      ORDER BY revenue DESC`, w.params);
  return rows.map((r) => {
    const spend = n(r.spend);
    const revenue = n(r.revenue);
    const clicks = n(r.clicks);
    const impressions = n(r.impressions);
    const conversions = n(r.conversions);
    return {
      key: String(r.key),
      label: dim === 'campaign' ? String(r.label) : (PLATFORM_LABEL[String(r.label)] ?? String(r.label)),
      spend: round2(spend), revenue: round2(revenue), roas: spend ? round2(revenue / spend) : 0,
      clicks, impressions, ctr: impressions ? round2((clicks / impressions) * 100) : 0,
      cpc: clicks ? round2(spend / clicks) : 0, cpm: impressions ? round2((spend / impressions) * 1000) : 0,
      conversions, cpa: conversions ? round2(spend / conversions) : 0,
    };
  });
}

/** Répartition des enregistrements par origine — affichée dans l'interface. */
export async function sourceMix(f: Filters): Promise<Array<{ source: string; orders: number; revenue: number; from: string; to: string }>> {
  const db = await getDb();
  const p = resolvePeriod(f);
  const w = whereSales(f, p.start, p.end);
  void w;
  const params: unknown[] = [f.env, p.start, p.end];
  const clauses = [`o.env = $1`, `o.created_at >= $2::date`, `o.created_at < ($3::date + interval '1 day')`];
  if (f.stores?.length) { params.push(f.stores); clauses.push(`o.store_id = ANY($${params.length}::text[])`); }
  const rows = await db.query<Record<string, unknown>>(
    `SELECT o.source, COUNT(*)::int AS orders, SUM(${NET_REVENUE}) AS revenue,
            to_char(MIN(o.created_at), 'YYYY-MM-DD') AS from, to_char(MAX(o.created_at), 'YYYY-MM-DD') AS to
       FROM orders o WHERE ${clauses.join(' AND ')} GROUP BY o.source ORDER BY orders DESC`, params);
  return rows.map((r) => ({ source: String(r.source), orders: Number(r.orders), revenue: round2(Number(r.revenue)), from: String(r.from), to: String(r.to) }));
}

export async function dailySeries(f: Filters, metric: 'revenueNet' | 'grossProfit' | 'orders' | 'adSpend' | 'roas' | 'aov' = 'revenueNet'): Promise<Array<{ day: string; value: number }>> {
  const db = await getDb();
  const p = resolvePeriod(f);
  const w = whereSales(f, p.start, p.end);
  const sales = await db.query<Record<string, unknown>>(
    `SELECT to_char(o.created_at, 'YYYY-MM-DD') AS day, SUM(o.gross) AS g, SUM(o.discount) AS d,
            SUM(o.refunds) AS r, SUM(o.cogs) AS c, COUNT(*)::int AS n
       FROM orders o WHERE ${w.sql} GROUP BY 1 ORDER BY 1`, w.params);
  const aw = whereAds(f, p.start, p.end);
  const ads = await db.query<Record<string, unknown>>(
    `SELECT to_char(m.day, 'YYYY-MM-DD') AS day, SUM(m.spend) AS spend, SUM(m.revenue) AS rev
       FROM ad_metrics m WHERE ${aw.sql} GROUP BY 1 ORDER BY 1`, aw.params);
  const adsByDay = new Map(ads.map((a) => [String(a.day), a]));
  const salesByDay = new Map(sales.map((s) => [String(s.day), s]));
  const out: Array<{ day: string; value: number }> = [];
  const start = new Date(p.start + 'T00:00:00Z');
  const end = new Date(p.end + 'T00:00:00Z');
  for (let t = start.getTime(); t <= end.getTime(); t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    const s = salesByDay.get(day);
    const a = adsByDay.get(day);
    const net = s ? n(s.g) - n(s.d) - n(s.r) : 0;
    const profit = s ? net - n(s.c) : 0;
    const orders = s ? n(s.n) : 0;
    const spend = a ? n(a.spend) : 0;
    const rev = a ? n(a.rev) : 0;
    const value = metric === 'revenueNet' ? net : metric === 'grossProfit' ? profit
      : metric === 'orders' ? orders : metric === 'adSpend' ? spend
      : metric === 'roas' ? (spend ? rev / spend : 0) : (orders ? net / orders : 0);
    out.push({ day, value: round2(value) });
  }
  return out;
}

export async function compareSeries(f: Filters): Promise<{ current: Array<{ day: string; value: number }>; previous: Array<{ day: string; value: number }> }> {
  const db = await getDb();
  const p = resolvePeriod(f);
  const current = await dailySeries(f, 'revenueNet');
  const w = whereSales(f, p.prevStart, p.prevEnd);
  const rows = await db.query<Record<string, unknown>>(
    `SELECT to_char(o.created_at, 'YYYY-MM-DD') AS day, SUM(${NET_REVENUE}) AS v
       FROM orders o WHERE ${w.sql} GROUP BY 1 ORDER BY 1`, w.params);
  const byDay = new Map(rows.map((r) => [String(r.day), n(r.v)]));
  const prevStart = new Date(p.prevStart + 'T00:00:00Z');
  const previous = current.map((_, i) => {
    const day = new Date(prevStart.getTime() + i * 86400000).toISOString().slice(0, 10);
    return { day, value: round2(byDay.get(day) ?? 0) };
  });
  return { current, previous };
}

/** Prévision : régression linéaire + saisonnalité hebdomadaire, IC 80 %. */
export async function forecast(f: Filters, horizon = 14, historyDays = 60): Promise<{
  history: Array<{ day: string; value: number }>;
  forecast: Array<{ day: string; value: number; low: number; high: number }>;
  rmse: number; method: string;
}> {
  const today = new Date();
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - (historyDays - 1) * 86400000);
  const series = await dailySeries({ ...f, start: start.toISOString().slice(0, 10), end: today.toISOString().slice(0, 10) }, 'revenueNet');
  const ys = series.map((s) => s.value);
  const len = ys.length;
  const method = 'Régression linéaire + saisonnalité hebdomadaire (IC 80 %)';
  if (len < 14) return { history: series, forecast: [], rmse: 0, method: 'données insuffisantes' };
  const mx = (len - 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / len;
  let num = 0;
  let den = 0;
  for (let i = 0; i < len; i += 1) { num += (i - mx) * (ys[i] - my); den += (i - mx) ** 2; }
  const slope = den ? num / den : 0;
  const intercept = my - slope * mx;
  const resid: Record<number, number[]> = {};
  for (let i = 0; i < len; i += 1) {
    const dow = new Date(series[i].day + 'T00:00:00Z').getUTCDay();
    const base = intercept + slope * i;
    (resid[dow] ??= []).push(ys[i] - base);
  }
  const season: Record<number, number> = {};
  for (const [dow, vals] of Object.entries(resid)) season[Number(dow)] = vals.reduce((a, b) => a + b, 0) / vals.length;
  let sq = 0;
  for (let i = 0; i < len; i += 1) {
    const dow = new Date(series[i].day + 'T00:00:00Z').getUTCDay();
    const pred = intercept + slope * i + (season[dow] ?? 0);
    sq += (ys[i] - pred) ** 2;
  }
  const rmse = Math.sqrt(sq / len);
  const out = [];
  for (let h = 1; h <= horizon; h += 1) {
    const d = new Date(Date.now() + h * 86400000).toISOString().slice(0, 10);
    const dow = new Date(d + 'T00:00:00Z').getUTCDay();
    const pred = Math.max(0, intercept + slope * (len - 1 + h) + (season[dow] ?? 0));
    out.push({ day: d, value: round2(pred), low: round2(Math.max(0, pred - 1.28 * rmse)), high: round2(pred + 1.28 * rmse) });
  }
  return { history: series, forecast: out, rmse: round2(rmse), method };
}

export async function anomalies(f: Filters, threshold = 2): Promise<Array<{ day: string; value: number; zscore: number; kind: 'pic' | 'creux'; expected: number }>> {
  const p = resolvePeriod(f);
  const series = await dailySeries({ ...f, start: p.start, end: p.end }, 'revenueNet');
  const values = series.map((s) => s.value);
  const mean = values.reduce((a, b) => a + b, 0) / (values.length || 1);
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length || 1);
  const sd = Math.sqrt(variance);
  return series
    .map((s) => ({ day: s.day, value: s.value, zscore: sd ? round2((s.value - mean) / sd) : 0, kind: (s.value >= mean ? 'pic' : 'creux') as 'pic' | 'creux', expected: round2(mean) }))
    .filter((r) => Math.abs(r.zscore) >= threshold);
}

export async function pareto(f: Filters): Promise<{ items: Array<BreakdownRow & { cumSharePct: number }>; productsFor80: number }> {
  const items = await breakdown(f, 'product', 200);
  const total = items.reduce((a, b) => a + b.revenue, 0) || 1;
  let cum = 0;
  const rows = items.map((i) => { cum += i.revenue; return { ...i, cumSharePct: round2((cum / total) * 100, 1) }; });
  const idx = rows.findIndex((r) => r.cumSharePct >= 80);
  return { items: rows, productsFor80: idx === -1 ? rows.length : idx + 1 };
}

export async function plStatement(f: Filters): Promise<{
  lines: Array<{ label: string; amount: number; kind: 'revenue' | 'minus' | 'subtotal' | 'total' }>;
  totals: Totals; ebitda: number; ebitdaPct: number; marginPct: number; breakeven: number | null;
}> {
  const p = resolvePeriod(f);
  const t = await totals(f, p.start, p.end);
  const platformFees = round2(t.adSpend * 0.12);
  const fixed = 4200;
  const opex = t.adSpend + platformFees + fixed;
  const ebitda = t.grossProfit - opex;
  const lines: Array<{ label: string; amount: number; kind: 'revenue' | 'minus' | 'subtotal' | 'total' }> = [
    { label: "Chiffre d'affaires brut", amount: t.revenueGross, kind: 'revenue' },
    { label: 'Remises', amount: -t.discounts, kind: 'minus' },
    { label: 'Retours / remboursements', amount: -t.refunds, kind: 'minus' },
    { label: 'CA net', amount: t.revenueNet, kind: 'subtotal' },
    { label: 'Coût des marchandises vendues', amount: -t.cogs, kind: 'minus' },
    { label: 'Marge brute', amount: t.grossProfit, kind: 'subtotal' },
    { label: 'Dépense publicitaire', amount: -t.adSpend, kind: 'minus' },
    { label: 'Frais plateformes (12 % du spend)', amount: -platformFees, kind: 'minus' },
    { label: 'Frais fixes', amount: -fixed, kind: 'minus' },
    { label: 'Résultat opérationnel (EBITDA)', amount: round2(ebitda), kind: 'total' },
  ];
  return {
    lines, totals: t, ebitda: round2(ebitda),
    ebitdaPct: t.revenueNet ? round2((ebitda / t.revenueNet) * 100, 1) : 0,
    marginPct: t.marginPct, breakeven: t.breakeven,
  };
}

function round2(v: number, d = 2): number {
  const f = 10 ** d;
  return Math.round((v + Number.EPSILON) * f) / f;
}
