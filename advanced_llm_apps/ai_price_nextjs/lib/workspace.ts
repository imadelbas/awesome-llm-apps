/**
 * Espace de travail = les paramètres de VOTRE entreprise (et non plus ceux de
 * la démonstration). Ils sont stockés en base, séparés par environnement, et
 * servent à calculer les indicateurs de pilotage : seuil de rentabilité, marge
 * de contribution, trésorerie restante (runway), objectifs par KPI.
 *
 * Rien n'est extrapolé : si les coûts fixes ou la trésorerie ne sont pas
 * renseignés, l'indicateur est marqué « à compléter » et jamais inventé.
 */
import { getDb } from './db';
import type { Env } from './env';
import { kpis, type Filters, type Kpi, type Totals } from './analytics';

export interface Workspace {
  env: Env;
  name: string;
  currency: string;
  monthlyFixedCosts: number;
  targetMarginPct: number;
  targetRoas: number;
  cashBalance: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface KpiPref {
  key: string;
  position: number;
  target: number | null;
}

/** KPI proposés dans le sélecteur du cockpit (ordre par défaut). */
export const KPI_LIBRARY: Array<{ key: keyof Totals; label: string; unit: 'currency' | 'percent' | 'int' | 'ratio'; goodUp: boolean; hint: string }> = [
  { key: 'revenueNet', label: 'CA net', unit: 'currency', goodUp: true, hint: 'ventes encaissables, remises et retours déduits' },
  { key: 'grossProfit', label: 'Marge brute', unit: 'currency', goodUp: true, hint: 'CA net moins le coût des marchandises' },
  { key: 'marginPct', label: 'Marge %', unit: 'percent', goodUp: true, hint: 'marge brute / CA net' },
  { key: 'orders', label: 'Commandes', unit: 'int', goodUp: true, hint: 'commandes non annulées' },
  { key: 'aov', label: 'Panier moyen', unit: 'currency', goodUp: true, hint: 'CA net / commandes' },
  { key: 'adSpend', label: 'Dépense publicitaire', unit: 'currency', goodUp: false, hint: 'Meta + TikTok + Google' },
  { key: 'roas', label: 'ROAS', unit: 'ratio', goodUp: true, hint: 'revenu publicitaire / dépense' },
  { key: 'mer', label: 'MER', unit: 'ratio', goodUp: true, hint: 'CA total / dépense publicitaire' },
  { key: 'cac', label: 'CAC', unit: 'currency', goodUp: false, hint: 'dépense / nouveaux clients' },
  { key: 'newCustomers', label: 'Nouveaux clients', unit: 'int', goodUp: true, hint: 'première commande sur la période' },
  { key: 'conversionRate', label: 'Taux de conversion', unit: 'percent', goodUp: true, hint: 'conversions / clics' },
  { key: 'ctr', label: 'CTR moyen', unit: 'percent', goodUp: true, hint: 'clics / impressions' },
  { key: 'returnRate', label: 'Taux de retour', unit: 'percent', goodUp: false, hint: 'remboursements / ventes brutes' },
  { key: 'refunds', label: 'Remboursements', unit: 'currency', goodUp: false, hint: 'montant remboursé' },
];

export const DEFAULT_KPIS = ['revenueNet', 'grossProfit', 'roas', 'cac'];

const lib = (key: string) => KPI_LIBRARY.find((k) => k.key === key);

export async function getWorkspace(env: Env): Promise<Workspace> {
  const db = await getDb();
  const row = await db.one<Record<string, unknown>>(`SELECT * FROM workspace WHERE env = $1`, [env]);
  if (!row) {
    const fallback: Workspace = {
      env, name: 'Mon entreprise', currency: 'EUR', monthlyFixedCosts: 0,
      targetMarginPct: 30, targetRoas: 3, cashBalance: 0, updatedBy: null, updatedAt: null,
    };
    return fallback;
  }
  return {
    env,
    name: String(row.name),
    currency: String(row.currency),
    monthlyFixedCosts: Number(row.monthly_fixed_costs),
    targetMarginPct: Number(row.target_margin_pct),
    targetRoas: Number(row.target_roas),
    cashBalance: Number(row.cash_balance),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  };
}

export async function saveWorkspace(
  env: Env, actor: string, input: Partial<Pick<Workspace,
  'name' | 'currency' | 'monthlyFixedCosts' | 'targetMarginPct' | 'targetRoas' | 'cashBalance'>>,
): Promise<Workspace> {
  const current = await getWorkspace(env);
  const next: Workspace = {
    ...current,
    ...(input.name !== undefined ? { name: String(input.name).slice(0, 80) } : {}),
    ...(input.currency !== undefined ? { currency: String(input.currency).slice(0, 8) } : {}),
    ...(input.monthlyFixedCosts !== undefined ? { monthlyFixedCosts: Math.max(0, Number(input.monthlyFixedCosts)) } : {}),
    ...(input.targetMarginPct !== undefined ? { targetMarginPct: Math.min(100, Math.max(0, Number(input.targetMarginPct))) } : {}),
    ...(input.targetRoas !== undefined ? { targetRoas: Math.max(0, Number(input.targetRoas)) } : {}),
    ...(input.cashBalance !== undefined ? { cashBalance: Math.max(0, Number(input.cashBalance)) } : {}),
  };
  const db = await getDb();
  await db.query(
    `INSERT INTO workspace (env, name, currency, monthly_fixed_costs, target_margin_pct, target_roas, cash_balance, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
     ON CONFLICT (env) DO UPDATE SET
       name = EXCLUDED.name, currency = EXCLUDED.currency,
       monthly_fixed_costs = EXCLUDED.monthly_fixed_costs,
       target_margin_pct = EXCLUDED.target_margin_pct,
       target_roas = EXCLUDED.target_roas,
       cash_balance = EXCLUDED.cash_balance,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [env, next.name, next.currency, next.monthlyFixedCosts, next.targetMarginPct,
      next.targetRoas, next.cashBalance, actor],
  );
  return getWorkspace(env);
}

export async function kpiPrefs(env: Env): Promise<KpiPref[]> {
  const db = await getDb();
  const rows = await db.query<{ key: string; position: number; target: number | null }>(
    `SELECT key, position, target FROM kpi_prefs WHERE env = $1 ORDER BY position`, [env]);
  if (rows.length === 0) {
    return DEFAULT_KPIS.map((key, position) => ({ key, position, target: null }));
  }
  return rows.map((r) => ({ key: r.key, position: Number(r.position), target: r.target === null ? null : Number(r.target) }));
}

/** Enregistre la sélection ordonnée ; les clés inconnues sont ignorées. */
export async function saveKpiPrefs(
  env: Env, items: Array<{ key: string; target?: number | null }>,
): Promise<KpiPref[]> {
  const clean = items
    .filter((i) => lib(i.key))
    .slice(0, 8)
    .map((i, position) => ({
      key: i.key,
      position,
      target: i.target === null || i.target === undefined || Number.isNaN(Number(i.target)) ? null : Number(i.target),
    }));
  const db = await getDb();
  const statements: Array<[string, unknown[]?]> = [[`DELETE FROM kpi_prefs WHERE env = $1`, [env]]];
  for (const item of clean) {
    statements.push([
      `INSERT INTO kpi_prefs (env, key, position, target) VALUES ($1,$2,$3,$4)`,
      [env, item.key, item.position, item.target],
    ]);
  }
  await db.batch(statements);
  return kpiPrefs(env);
}

/**
 * Indicateurs de santé financière dérivés — calculés depuis les mêmes agrégats
 * que le tableau de bord, donc jamais incohérents avec les tuiles KPI.
 *  - marge de contribution = marge brute − dépense publicitaire
 *  - seuil de rentabilité    = coûts fixes / taux de marge de contribution
 *  - runway                  = trésorerie / brûlage mensuel net
 */
export interface Health {
  contributionMargin: number;
  contributionRatePct: number;
  fixedCosts: number;
  fixedCostsDeclared: boolean;
  operatingResult: number;
  breakevenRevenue: number | null;
  breakevenGapRevenue: number | null;
  runwayMonths: number | null;
  cashBalance: number;
  cashDeclared: boolean;
  netMonthlyBurn: number;
  targetMarginPct: number;
  marginGapPct: number;
  perDay: { revenueNeeded: number; revenueCurrent: number } | null;
}

export function health(raw: Totals, period: { start: string; end: string }, ws: Workspace): Health {
  const days = Math.max(1, Math.round((new Date(period.end).getTime() - new Date(period.start).getTime()) / 86400000) + 1);
  const months = days / 30.44;
  const fixedCosts = ws.monthlyFixedCosts * months;
  const contributionMargin = raw.grossProfit - raw.adSpend;
  const contributionRate = raw.revenueNet > 0 ? contributionMargin / raw.revenueNet : 0;
  const operatingResult = contributionMargin - fixedCosts;
  // Seuil de rentabilité uniquement calculable si la marge de contribution est positive.
  const breakevenRevenue = fixedCosts > 0 && contributionRate > 0 ? fixedCosts / contributionRate : null;
  const netMonthlyBurn = months > 0 ? -operatingResult / months : 0;
  const runwayMonths = ws.cashBalance > 0 && netMonthlyBurn > 0 ? ws.cashBalance / netMonthlyBurn : null;
  return {
    contributionMargin: Math.round(contributionMargin * 100) / 100,
    contributionRatePct: Math.round(contributionRate * 1000) / 10,
    fixedCosts: Math.round(fixedCosts * 100) / 100,
    fixedCostsDeclared: ws.monthlyFixedCosts > 0,
    operatingResult: Math.round(operatingResult * 100) / 100,
    breakevenRevenue: breakevenRevenue === null ? null : Math.round(breakevenRevenue * 100) / 100,
    breakevenGapRevenue: breakevenRevenue === null ? null : Math.round((raw.revenueNet - breakevenRevenue) * 100) / 100,
    runwayMonths: runwayMonths === null ? null : Math.round(runwayMonths * 10) / 10,
    cashBalance: ws.cashBalance,
    cashDeclared: ws.cashBalance > 0,
    netMonthlyBurn: Math.round(netMonthlyBurn * 100) / 100,
    targetMarginPct: ws.targetMarginPct,
    marginGapPct: Math.round((raw.marginPct - ws.targetMarginPct) * 10) / 10,
    perDay: breakevenRevenue === null ? null : {
      revenueNeeded: Math.round((breakevenRevenue / days) * 100) / 100,
      revenueCurrent: Math.round((raw.revenueNet / days) * 100) / 100,
    },
  };
}

/** Tuiles du cockpit « Mon entreprise » : sélection utilisateur + objectifs. */
export async function cockpitKpis(
  f: Filters,
): Promise<{ items: KpiWithTarget[]; raw: Totals; period: { start: string; end: string; label: string }; extra: Kpi | null }> {
  const [k, prefs, ws] = await Promise.all([kpis(f), kpiPrefs(f.env), getWorkspace(f.env)]);
  const all = new Map(k.items.map((i) => [i.key, i]));
  const items: KpiWithTarget[] = [];
  for (const pref of prefs) {
    const base = all.get(pref.key);
    if (!base) continue;
    const target = pref.target;
    items.push({ ...base, target, targetGapPct: target && target !== 0 ? Math.round(((base.value - target) / Math.abs(target)) * 1000) / 10 : null });
  }
  return {
    items,
    raw: k.raw,
    period: k.period,
    extra: all.get('roas') ?? null,
  };
}

export interface KpiWithTarget extends Kpi {
  target?: number | null;
  targetGapPct?: number | null;
}

export { DEFAULT_KPIS as KPIS_FALLBACK };
export { lib as kpiMeta };
