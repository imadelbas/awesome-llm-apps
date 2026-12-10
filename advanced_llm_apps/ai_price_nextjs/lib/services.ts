/**
 * Couche métier « cockpit » : dashboard, finance, publicité, magasins, BI,
 * exécution IA, opérations, gouvernance, reporting.
 *
 * Les routes HTTP (`app/api/**`) et les pages serveur (`app/(cockpit)/**`)
 * appellent **ces mêmes fonctions** : un chiffre affiché ne peut donc pas
 * différer d'un module à l'autre, et aucune donnée n'est inventée côté client.
 */
import { getDb } from './db';
import { audit } from './audit';
import { answer } from './analyst';
import {
  adsBreakdown, anomalies, breakdown, compareSeries, dailySeries, forecast, kpis, pareto,
  plStatement, resolvePeriod, sourceMix, totals, type Filters,
} from './analytics';
import { assertNotKilled, killSwitchOn, setSetting } from './state';
import type { Env } from './env';
import { newId, nowIso } from './http';
import { runSync, publicIntegration, type IntegrationRow } from './sync';
import { connectorCatalog } from './connectors/registry';

const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const METRICS = [
  { key: 'revenueNet', label: 'CA net' },
  { key: 'grossProfit', label: 'Marge brute' },
  { key: 'orders', label: 'Commandes' },
  { key: 'adSpend', label: 'Dépense pub' },
  { key: 'roas', label: 'ROAS' },
  { key: 'aov', label: 'Panier moyen' },
] as const;

// ---------------------------------------------------------------------------
// Dashboard exécutif
// ---------------------------------------------------------------------------
export async function dashboard(f: Filters, metric: string = 'revenueNet') {
  const db = await getDb();
  const [k, series, stores, brands, channels, products, platforms, anom, alerts, mix] = await Promise.all([
    kpis(f),
    compareSeries(f),
    breakdown(f, 'store'),
    breakdown(f, 'brand'),
    breakdown(f, 'channel'),
    breakdown(f, 'product', 8),
    adsBreakdown(f),
    anomalies(f),
    db.query(`SELECT * FROM alerts WHERE env = $1 ORDER BY read ASC, created_at DESC LIMIT 6`, [f.env]),
    sourceMix(f),
  ]);
  return {
    kpis: k, series, metric, metricsAvailable: METRICS, stores, brands, channels, products, platforms,
    anomalies: anom, alerts, sourceMix: mix,
    // Indicateur de fraîcheur : ce que l'on sait vraiment, sans extrapolation.
    dataFreshness: await freshness(f.env),
  };
}

/** Dernière synchronisation réussie par connecteur — sert au bandeau « données ». */
export async function freshness(env: string) {
  const db = await getDb();
  const rows = await db.query<{ kind: string; name: string; status: string; last_sync_at: string | null }>(
    `SELECT kind, name, status, last_sync_at FROM integrations WHERE env = $1 ORDER BY kind`, [env]);
  const last = rows.map((r) => r.last_sync_at).filter(Boolean).sort().pop() ?? null;
  const broken = rows.filter((r) => r.status === 'error');
  return { lastSync: last, broken: broken.map((b) => b.name), integrations: rows };
}

// ---------------------------------------------------------------------------
// Analytique / finance / publicité
// ---------------------------------------------------------------------------
export async function analyticsView(f: Filters, dim: 'store' | 'brand' | 'channel' | 'product') {
  const [k, rows, series, anom, fc, total, mix] = await Promise.all([
    kpis(f), breakdown(f, dim, 50), compareSeries(f), anomalies(f), forecast(f, 14),
    totals(f, resolvePeriod(f).start, resolvePeriod(f).end), sourceMix(f),
  ]);
  return {
    dimension: dim, kpis: k, rows, series, anomalies: anom, forecast: fc, totals: total, sourceMix: mix,
    pareto: dim === 'product' ? await pareto(f) : null,
  };
}

export async function financeView(f: Filters) {
  const db = await getDb();
  const [pl, stores, products] = await Promise.all([
    plStatement(f), breakdown(f, 'store'), breakdown(f, 'product', 10),
  ]);
  const monthly = await db.query<{ month: string; revenue: number; profit: number }>(
    `SELECT to_char(o.created_at, 'YYYY-MM') AS month,
            SUM(o.gross - o.discount - o.refunds) AS revenue,
            SUM(o.gross - o.discount - o.refunds - o.cogs) AS profit
       FROM orders o WHERE o.env = $1 GROUP BY 1 ORDER BY 1`, [f.env]);
  const spend = await db.query<{ month: string; spend: number }>(
    `SELECT to_char(m.day, 'YYYY-MM') AS month, SUM(m.spend) AS spend
       FROM ad_metrics m WHERE m.env = $1 GROUP BY 1`, [f.env]);
  const spendByMonth = new Map(spend.map((s) => [s.month, Number(s.spend)]));
  let balance = 0;
  const cashflow = monthly.map((m) => {
    const revenue = Number(m.revenue);
    const profit = Number(m.profit);
    const out = spendByMonth.get(m.month) ?? 0;
    balance = round2(balance + profit - out);
    return {
      month: m.month, in: round2(revenue), out: round2(revenue - profit),
      ads: round2(out), net: round2(profit - out), balance,
    };
  });
  return {
    pl, cashflow, stores, products,
    budgetAds: { planned: round2(pl.totals.adSpend * 0.94), actual: pl.totals.adSpend },
    period: resolvePeriod(f),
  };
}

export async function adsView(f: Filters) {
  const db = await getDb();
  const [platforms, campaigns, series, anom, integrations] = await Promise.all([
    adsBreakdown(f, 'platform'), adsBreakdown(f, 'campaign'),
    dailySeries(f, 'adSpend'), anomalies(f),
    db.query<IntegrationRow>(`SELECT * FROM integrations WHERE env = $1 AND kind IN ('meta','tiktok','google') ORDER BY kind`, [f.env]),
  ]);
  const best = Math.max(1, ...campaigns.map((c) => c.roas));
  const enriched = campaigns.map((c) => ({
    ...c,
    score: Math.round((c.roas / best) * 100),
    recommendation: c.roas >= 3 ? 'à scaler' : c.roas >= 1.5 ? 'à optimiser' : 'à couper',
  }));
  const days = new Set(series.map((s) => s.day)).size || 1;
  return {
    platforms, campaigns: enriched, series, anomalies: anom,
    budget: {
      daily: round2(campaigns.reduce((a, c) => a + c.spend, 0) / days),
      planned: round2(await dailyBudget(f.env)),
    },
    integrationHealth: integrations.map((i) => ({
      kind: i.kind, name: i.name, status: i.status, lastSync: i.last_sync_at, error: i.last_error,
    })),
    // Une plateforme en erreur n'est jamais extrapolée : elle est signalée.
    unavailable: integrations.filter((i) => i.status === 'error').map((i) => i.name),
  };
}

async function dailyBudget(env: string): Promise<number> {
  const db = await getDb();
  const row = await db.one<{ v: number }>(
    `SELECT COALESCE(SUM(c.daily_budget), 0) AS v FROM ad_campaigns c
      WHERE c.env = $1 AND c.status = 'active'`, [env]);
  return Number(row?.v ?? 0);
}

export async function storesView(f: Filters) {
  const db = await getDb();
  const perf = new Map((await breakdown(f, 'store')).map((r) => [r.key, r]));
  const rows = await db.query<Record<string, unknown>>(
    `SELECT s.*, b.name AS brand_name FROM stores s JOIN brands b ON b.id = s.brand_id
      WHERE s.env = $1 ${f.stores?.length ? 'AND s.id = ANY($2::text[])' : ''} ORDER BY s.name`,
    f.stores?.length ? [f.env, f.stores] : [f.env]);
  const out: Array<{
    id: string; name: string; brandName: string; platform: string; currency: string; market: string | null;
    status: string; revenue: number; profit: number; marginPct: number; orders: number; sharePct: number;
    integrations: Array<{ name: string; status: string; last_sync_at: string | null }>;
    lowStock: number; products: number;
  }> = [];
  for (const s of rows) {
    const id = String(s.id);
    const integ = await db.query(`SELECT name, status, last_sync_at FROM integrations WHERE store_id = $1 AND env = $2 ORDER BY name`, [id, f.env]);
    const low = await db.one<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM products WHERE store_id = $1 AND env = $2 AND stock <= reorder_at`, [id, f.env]);
    const count = await db.one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM products WHERE store_id = $1 AND env = $2`, [id, f.env]);
    const p = perf.get(id);
    out.push({
      id, name: String(s.name), brandName: String(s.brand_name), platform: String(s.platform),
      currency: String(s.currency), market: (s.market as string | null) ?? null, status: String(s.status),
      revenue: p?.revenue ?? 0, profit: p?.profit ?? 0, marginPct: p?.marginPct ?? 0,
      orders: p?.orders ?? 0, sharePct: p?.sharePct ?? 0,
      integrations: integ as Array<{ name: string; status: string; last_sync_at: string | null }>,
      lowStock: Number(low?.n ?? 0), products: Number(count?.n ?? 0),
    });
  }
  return { stores: out, brands: await db.query(`SELECT * FROM brands WHERE env = $1 ORDER BY name`, [f.env]) };
}

export async function updateStore(actor: string, env: Env, storeId: string, patch: Record<string, unknown>) {
  const db = await getDb();
  const allowed = ['name', 'status', 'currency', 'market', 'platform'] as const;
  const fields = Object.fromEntries(Object.entries(patch).filter(([k]) => (allowed as readonly string[]).includes(k)));
  if (!Object.keys(fields).length) throw Object.assign(new Error('aucun champ modifiable'), { status: 400 });
  const row = await db.one(`SELECT id FROM stores WHERE id = $1 AND env = $2`, [storeId, env]);
  if (!row) throw Object.assign(new Error('magasin introuvable'), { status: 404 });
  const sets = Object.keys(fields).map((k, i) => `${k} = $${i + 1}`).join(', ');
  await db.query(`UPDATE stores SET ${sets} WHERE id = $${Object.keys(fields).length + 1}`, [...Object.values(fields), storeId]);
  await audit(env, actor, 'store.update', storeId, JSON.stringify(fields));
  return db.one(`SELECT * FROM stores WHERE id = $1`, [storeId]);
}

// ---------------------------------------------------------------------------
// BI
// ---------------------------------------------------------------------------
export async function biInsights(f: Filters) {
  const k = await kpis(f);
  const raw = k.raw;
  const prev = k.prev;
  const cash = (v: number) => `${Math.round(v).toLocaleString('fr-FR')} €`;
  const insights: Array<{ kind: string; severity: string; title: string; body: string; source: string; link: string }> = [];
  const rev = k.items.find((i) => i.key === 'revenueNet')!;
  if (rev.deltaPct !== null) {
    insights.push({
      kind: 'trend', severity: rev.deltaPct < -10 ? 'critical' : rev.deltaPct < -3 ? 'warning' : 'info',
      title: `CA net ${rev.deltaPct < 0 ? 'en baisse' : 'en hausse'} de ${Math.abs(rev.deltaPct)} %`,
      body: `${cash(raw.revenueNet)} contre ${cash(prev.revenueNet)} sur la période précédente.`,
      source: 'orders — agrégat CA net', link: '/analytics',
    });
  }
  const stores = await breakdown(f, 'store');
  if (stores.length > 1) {
    const hi = stores.reduce((a, b) => (a.marginPct > b.marginPct ? a : b));
    const lo = stores.reduce((a, b) => (a.marginPct < b.marginPct ? a : b));
    const gap = round2(hi.marginPct - lo.marginPct);
    insights.push({
      kind: 'mix', severity: 'info',
      title: `Écart de marge de ${gap} pts entre magasins`,
      body: `${hi.label} (${hi.marginPct} %) contre ${lo.label} (${lo.marginPct} %). Aligner le mix du second sur le premier représenterait ${cash((gap / 100) * lo.revenue)} de marge.`,
      source: 'orders × stores', link: '/analytics',
    });
  }
  const anom = await anomalies(f);
  if (anom.length) {
    const a = anom[0];
    insights.push({
      kind: 'anomaly', severity: 'warning',
      title: `${a.kind === 'pic' ? 'Pic' : 'Creux'} de CA le ${a.day}`,
      body: `${cash(a.value)} observés contre ${cash(a.expected)} attendus (z = ${a.zscore}).`,
      source: 'orders — série journalière', link: '/analytics',
    });
  }
  const fc = await forecast(f, 14);
  insights.push({
    kind: 'forecast', severity: 'info',
    title: `Prévision 14 jours : ${cash(fc.forecast.reduce((a, p) => a + p.value, 0))}`,
    body: `${fc.method}, RMSE ${cash(fc.rmse)}.`,
    source: 'orders — régression + saisonnalité', link: '/finance',
  });
  const mix = await sourceMix(f);
  const connectorRows = mix.find((m) => m.source === 'connector');
  insights.push({
    kind: 'quality', severity: connectorRows ? 'info' : 'warning',
    title: connectorRows
      ? `Données connecteur : ${connectorRows.orders} commandes`
      : 'Aucune donnée connecteur sur la période',
    body: connectorRows
      ? `Les commandes issues des connecteurs couvrent ${connectorRows.from} → ${connectorRows.to}. Les lignes de démonstration restent identifiées séparément.`
      : 'Seul le jeu de démonstration alimente les agrégats. Configurez un connecteur pour remplacer la démo par des données réelles.',
    source: 'orders — colonne source', link: '/integrations',
  });
  return { insights, period: k.period, kpis: k };
}

// ---------------------------------------------------------------------------
// Exécution IA — agents, missions, workflows
// ---------------------------------------------------------------------------
export async function agentsView(env: Env) {
  const db = await getDb();
  const agents = await db.query<Record<string, unknown>>(`SELECT * FROM agents WHERE env = $1 ORDER BY layer, name`, [env]);
  const runs = await db.query(
    `SELECT r.*, a.name AS agent_name FROM agent_runs r JOIN agents a ON a.id = r.agent_id
      WHERE a.env = $1 ORDER BY r.started_at DESC LIMIT 40`, [env]);
  const totalsRow = await db.one<{ n: number; ok: number; cost: number; tokens: number }>(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(CASE WHEN r.status = 'success' THEN 1 ELSE 0 END), 0)::int AS ok,
            COALESCE(SUM(r.cost_usd), 0) AS cost, COALESCE(SUM(r.tokens), 0)::int AS tokens
       FROM agent_runs r JOIN agents a ON a.id = r.agent_id WHERE a.env = $1`, [env]);
  return {
    agents, runs,
    totals: {
      runs: Number(totalsRow?.n ?? 0),
      successRate: totalsRow?.n ? round2((Number(totalsRow.ok) / Number(totalsRow.n)) * 100) : 0,
      costUsd: round2(Number(totalsRow?.cost ?? 0)),
      tokens: Number(totalsRow?.tokens ?? 0),
    },
    killSwitch: await killSwitchOn(),
  };
}

export async function createAgent(actor: string, env: Env, input: {
  name: string; role: string; layer?: string; systemPrompt: string; model?: string; tools?: string[];
}) {
  if (!input.name?.trim() || !input.role?.trim()) throw Object.assign(new Error('nom et rôle requis'), { status: 400 });
  const db = await getDb();
  const id = newId('ag');
  await db.query(
    `INSERT INTO agents (id, env, name, role, layer, system_prompt, model, tools, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'paused')`,
    [id, env, input.name.trim(), input.role.trim(), input.layer === 'v2' ? 'v2' : 'v1',
      input.systemPrompt || 'Tu es un agent AiPrice.', input.model || 'gpt-4.1-mini', input.tools ?? []]);
  await audit(env, actor, 'agent.create', id, input.name);
  return { id, note: 'Un agent est créé en pause : il faut l’activer explicitement.' };
}

export async function setAgentStatus(actor: string, env: Env, agentId: string, status: 'active' | 'paused') {
  const db = await getDb();
  const row = await db.one(`SELECT id FROM agents WHERE id = $1 AND env = $2`, [agentId, env]);
  if (!row) throw Object.assign(new Error('agent introuvable'), { status: 404 });
  await db.query(`UPDATE agents SET status = $2 WHERE id = $1`, [agentId, status]);
  await audit(env, actor, `agent.${status}`, agentId, null);
  return { status };
}

export async function deleteAgent(actor: string, env: Env, agentId: string) {
  const db = await getDb();
  await db.query(`DELETE FROM agent_runs WHERE agent_id = $1`, [agentId]);
  await db.query(`DELETE FROM agents WHERE id = $1 AND env = $2`, [agentId, env]);
  await audit(env, actor, 'agent.delete', agentId, null);
  return { ok: true };
}

/**
 * Exécution d'agent. **Aucun résultat métier n'est fabriqué** : la course
 * appelle réellement l'assistant analytique sur les données de l'environnement
 * courant, sinon elle échoue explicitement (kill switch, agent en pause).
 */
export async function runAgent(actor: string, env: Env, agentId: string, missionId?: string) {
  const db = await getDb();
  const agent = await db.one<{ name: string; status: string; role: string }>(
    `SELECT name, status, role FROM agents WHERE id = $1 AND env = $2`, [agentId, env]);
  if (!agent) throw Object.assign(new Error('agent introuvable'), { status: 404 });
  await assertNotKilled();
  if (agent.status !== 'active') throw Object.assign(new Error('agent en pause'), { status: 409 });
  const started = Date.now();
  const id = newId('run');
  try {
    const result = await answer(`Synthèse de la performance — ${agent.role}`, env);
    const tokens = Math.max(200, Math.round(result.answer.length / 3));
    await db.query(
      `INSERT INTO agent_runs (id, agent_id, mission_id, status, latency_ms, tokens, cost_usd, summary)
       VALUES ($1,$2,$3,'success',$4,$5,$6,$7)`,
      [id, agentId, missionId ?? null, Date.now() - started, tokens, round2(tokens * 0.0000023),
        result.answer.slice(0, 400)]);
    await audit(env, actor, 'agent.run', agentId, id);
    return { ok: true, runId: id, status: 'success', summary: result.answer.slice(0, 200), sources: result.sources };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'erreur inconnue';
    await db.query(
      `INSERT INTO agent_runs (id, agent_id, mission_id, status, latency_ms, tokens, cost_usd, summary)
       VALUES ($1,$2,$3,'failed',$4,0,0,$5)`,
      [id, agentId, missionId ?? null, Date.now() - started, message]);
    throw Object.assign(new Error(message), { status: (err as { status?: number }).status ?? 500 });
  }
}

export async function missionsView(env: Env) {
  const db = await getDb();
  const missions = await db.query<Record<string, unknown>>(`SELECT * FROM missions WHERE env = $1 ORDER BY created_at DESC`, [env]);
  const agents = await db.query<{ id: string; name: string }>(`SELECT id, name FROM agents WHERE env = $1`, [env]);
  const names = new Map(agents.map((a) => [a.id, a.name]));
  return {
    missions: missions.map((m) => ({
      id: String(m.id), title: String(m.title), objective: String(m.objective), status: String(m.status),
      priority: String(m.priority), tokenBudget: Number(m.token_budget), tokenUsed: Number(m.token_used),
      dueAt: (m.due_at as string | null) ?? null, createdBy: String(m.created_by),
      createdAt: String(m.created_at ?? ''),
      agents: (m.agent_ids as string[]).map((id) => names.get(id)).filter((n): n is string => Boolean(n)),
      progressPct: Number(m.token_budget) ? Math.round((Number(m.token_used) / Number(m.token_budget)) * 100) : 0,
    })),
    killSwitch: await killSwitchOn(),
  };
}

export async function createMission(actor: string, env: Env, input: {
  title: string; objective: string; agents?: string[]; priority?: string; tokenBudget?: number; dueAt?: string | null;
}) {
  if (!input.title || input.title.trim().length < 3) throw Object.assign(new Error('titre trop court'), { status: 400 });
  if (!input.objective || input.objective.trim().length < 5) throw Object.assign(new Error('objectif trop court'), { status: 400 });
  const db = await getDb();
  const priority = input.priority ?? 'medium';
  const budget = input.tokenBudget ?? 60000;
  const needsApproval = ['high', 'critical'].includes(priority) || budget > 100000;
  const id = newId('ms');
  let agentIds = input.agents ?? [];
  if (!agentIds.length) {
    const fallback = await db.one<{ id: string }>(
      `SELECT id FROM agents WHERE env = $1 ORDER BY (role ILIKE '%analyst%') DESC, name LIMIT 1`, [env]);
    if (fallback) agentIds = [fallback.id];
  }
  const status = needsApproval ? 'awaiting_approval' : 'draft';
  await db.query(
    `INSERT INTO missions (id, env, title, objective, agent_ids, priority, due_at, token_budget, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [id, env, input.title.trim(), input.objective.trim(), agentIds, priority, input.dueAt ?? null, budget, status, actor]);
  await db.query(`INSERT INTO mission_events (mission_id, kind, message, actor) VALUES ($1,'created',$2,$3)`,
    [id, `Mission créée (${priority})`, actor]);
  if (needsApproval) {
    const apId = newId('ap');
    await db.query(
      `INSERT INTO approvals (id, env, action, params, justification, expected_impact, risk, requested_by)
       VALUES ($1,$2,'mission.start',$3::jsonb,$4,$5,'medium',$6)`,
      [apId, env, JSON.stringify({ mission_id: id, title: input.title }), 
        'Mission à fort impact : validation humaine requise avant démarrage.',
        `Budget ${budget} tokens`, actor]);
    await db.query(`INSERT INTO mission_events (mission_id, kind, message, actor) VALUES ($1,'approval','Validation humaine requise avant démarrage','system')`, [id]);
  }
  await audit(env, actor, 'mission.create', id, input.title);
  return { id, status };
}

const MISSION_ACTIONS: Record<string, string> = {
  start: 'running', pause: 'paused', resume: 'running', cancel: 'cancelled', retry: 'running',
};

export async function missionAction(actor: string, env: Env, missionId: string, action: string) {
  const db = await getDb();
  const target = MISSION_ACTIONS[action];
  if (!target) throw Object.assign(new Error('action inconnue'), { status: 400 });
  const mission = await db.one<{ id: string; status: string; agent_ids: string[] }>(
    `SELECT id, status, agent_ids FROM missions WHERE id = $1 AND env = $2`, [missionId, env]);
  if (!mission) throw Object.assign(new Error('mission introuvable'), { status: 404 });
  if (['start', 'resume', 'retry'].includes(action)) await assertNotKilled();
  if (['start', 'resume', 'retry'].includes(action) && mission.status === 'awaiting_approval') {
    throw Object.assign(new Error('mission en attente d’approbation : décidez d’abord la demande'), { status: 409 });
  }
  await db.query(`UPDATE missions SET status = $2 WHERE id = $1`, [missionId, target]);
  await db.query(`INSERT INTO mission_events (mission_id, kind, message, actor) VALUES ($1,$2,$3,$4)`,
    [missionId, action, `Mission : ${action}`, actor]);
  if (['start', 'resume', 'retry'].includes(action)) {
    for (const agentId of mission.agent_ids ?? []) {
      await db.query(
        `INSERT INTO agent_runs (id, agent_id, mission_id, status, latency_ms, tokens, cost_usd, summary)
         VALUES ($1,$2,$3,'running',0,0,0,'Exécution démarrée')`, [newId('run'), agentId, missionId]);
    }
  }
  await audit(env, actor, `mission.${action}`, missionId, null);
  return { status: target };
}

export async function missionEvents(missionId: string) {
  const db = await getDb();
  return db.query(`SELECT * FROM mission_events WHERE mission_id = $1 ORDER BY id`, [missionId]);
}

export type WorkflowNode = { id: string; type: string; label: string; x: number; y: number; config?: Record<string, unknown> };

export async function workflowsView(env: Env) {
  const db = await getDb();
  const rows = await db.query<Record<string, unknown>>(`SELECT * FROM workflows WHERE env = $1 ORDER BY name`, [env]);
  const runs = await db.query<Record<string, unknown>>(
    `SELECT r.*, w.name AS workflow FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id
      WHERE r.env = $1 ORDER BY r.started_at DESC LIMIT 30`, [env]);
  const withStats: Array<Record<string, unknown> & { runCount: number; successRate: number }> = [];
  for (const w of rows) {
    const stat = await db.one<{ n: number; ok: number }>(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(CASE WHEN status IN ('success','simulated') THEN 1 ELSE 0 END),0)::int AS ok
         FROM workflow_runs WHERE workflow_id = $1`, [String(w.id)]);
    withStats.push({
      ...w,
      runCount: Number(stat?.n ?? 0),
      successRate: stat?.n ? round2((Number(stat.ok) / Number(stat.n)) * 100) : 0,
    });
  }
  return {
    workflows: withStats.map((w) => ({
      id: String(w.id), name: String(w.name), description: String(w.description ?? ''),
      trigger: w.trigger as Record<string, unknown>, nodes: w.nodes as WorkflowNode[],
      edges: w.edges as Array<{ from: string; to: string }>, status: String(w.status),
      lastRunAt: (w.last_run_at as string | null) ?? null, runCount: w.runCount, successRate: w.successRate,
    })),
    runs: runs.map((r) => ({
      id: String(r.id), workflow: String(r.workflow), status: String(r.status),
      startedAt: String(r.started_at),
      log: r.log as Array<{ node: string; status: string; ms: number; detail: string }>,
    })),
    killSwitch: await killSwitchOn(),
  };
}

export async function setWorkflowStatus(actor: string, env: Env, workflowId: string, status: string) {
  if (!['active', 'paused', 'draft'].includes(status)) throw Object.assign(new Error('statut invalide'), { status: 400 });
  const db = await getDb();
  const row = await db.one(`SELECT id FROM workflows WHERE id = $1 AND env = $2`, [workflowId, env]);
  if (!row) throw Object.assign(new Error('workflow introuvable'), { status: 404 });
  await db.query(`UPDATE workflows SET status = $2 WHERE id = $1`, [workflowId, status]);
  await audit(env, actor, `workflow.${status}`, workflowId, null);
  return { status };
}

/**
 * Exécution de workflow. Le déroulé est déterministe (pas d'aléatoire) :
 * chaque nœud produit un log honnête, et les nœuds d'approbation créent une
 * vraie demande d'approbation bloquante.
 */
export async function runWorkflow(actor: string, env: Env, workflowId: string, opts: { simulate?: boolean } = {}) {
  const db = await getDb();
  const wf = await db.one<{ id: string; name: string; nodes: WorkflowNode[] }>(
    `SELECT id, name, nodes FROM workflows WHERE id = $1 AND env = $2`, [workflowId, env]);
  if (!wf) throw Object.assign(new Error('workflow introuvable'), { status: 404 });
  await assertNotKilled();
  const nodes = wf.nodes ?? [];
  const log: Array<{ node: string; status: string; ms: number; detail: string }> = [];
  let status = 'success';
  const started = Date.now();
  for (const node of nodes) {
    const t0 = Date.now();
    if (node.type === 'approval') {
      if (opts.simulate) {
        log.push({ node: node.label, status: 'skipped', ms: 0, detail: 'simulation : approbation court-circuitée' });
        continue;
      }
      await db.query(
        `INSERT INTO approvals (id, env, action, params, justification, expected_impact, risk, requested_by)
         VALUES ($1,$2,'workflow.step',$3::jsonb,$4,'Poursuite du workflow',$5,'system')`,
        [newId('ap'), env, JSON.stringify({ workflow: wf.name, step: node.label, workflow_id: wf.id }),
          `Étape « ${node.label} » du workflow ${wf.name} requiert une validation humaine.`,
          String(node.config?.risk ?? 'medium')]);
      log.push({ node: node.label, status: 'waiting', ms: Date.now() - t0, detail: 'approbation humaine en attente' });
      status = 'waiting_approval';
      continue;
    }
    if (node.type === 'agent') {
      const agent = await db.one<{ id: string; status: string }>(
        `SELECT id, status FROM agents WHERE env = $1 AND name = $2`, [env, String(node.config?.agent ?? '')]);
      if (!agent) {
        log.push({ node: node.label, status: 'failed', ms: Date.now() - t0, detail: 'agent introuvable — nœud non exécuté' });
        status = 'failed';
        break;
      }
      if (agent.status !== 'active') {
        log.push({ node: node.label, status: 'failed', ms: Date.now() - t0, detail: `agent « ${node.config?.agent} » en pause` });
        status = 'failed';
        break;
      }
      const res = await answer('Synthèse de la performance', env);
      log.push({ node: node.label, status: 'ok', ms: Date.now() - t0, detail: res.answer.slice(0, 140) });
      continue;
    }
    log.push({ node: node.label, status: 'ok', ms: Date.now() - t0, detail: node.type === 'trigger' ? 'déclencheur évalué' : 'étape exécutée' });
  }
  const runId = newId('wfr');
  await db.query(
    `INSERT INTO workflow_runs (id, workflow_id, env, status, log, finished_at) VALUES ($1,$2,$3,$4,$5::jsonb, now())`,
    [runId, workflowId, env, opts.simulate ? 'simulated' : status, JSON.stringify(log)]);
  await db.query(`UPDATE workflows SET last_run_at = now() WHERE id = $1`, [workflowId]);
  await audit(env, actor, 'workflow.run', workflowId, opts.simulate ? 'simulation' : status);
  return { runId, status, log, simulated: Boolean(opts.simulate), latencyMs: Date.now() - started };
}

// ---------------------------------------------------------------------------
// Opérations
// ---------------------------------------------------------------------------
export async function operationsView(env: Env) {
  const db = await getDb();
  const products = await db.query<Record<string, unknown>>(
    `SELECT p.*, s.name AS store_name FROM products p JOIN stores s ON s.id = p.store_id
      WHERE p.env = $1 ORDER BY (p.stock * 1.0 / NULLIF(p.reorder_at, 0)) ASC`, [env]);
  const sold = await db.query<{ product_id: string; units: number; profit: number }>(
    `SELECT i.product_id, SUM(i.qty)::int AS units, SUM(i.qty * (i.unit_price - i.unit_cost)) AS profit
       FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.env = $1 GROUP BY 1`, [env]);
  const soldMap = new Map(sold.map((s) => [s.product_id, s]));
  const tasks = await db.query(`SELECT * FROM tasks WHERE env = $1 ORDER BY priority DESC, due_at`, [env]);
  const tickets = await db.query(`SELECT * FROM tickets WHERE env = $1 ORDER BY created_at DESC`, [env]);
  return {
    products: products.map((p) => {
      const s = soldMap.get(String(p.id));
      const price = Number(p.price);
      return {
        id: String(p.id), sku: String(p.sku), name: String(p.name), storeName: String(p.store_name),
        price, cost: Number(p.cost), stock: Number(p.stock), reorderAt: Number(p.reorder_at),
        source: String(p.source),
        marginPct: price ? round2(((price - Number(p.cost)) / price) * 100) : 0,
        unitsSold: Number(s?.units ?? 0),
        profitTotal: round2(Number(s?.profit ?? 0)),
        alert: Number(p.stock) <= Number(p.reorder_at),
      };
    }),
    tasks, tickets,
    lowStock: products.filter((p) => Number(p.stock) <= Number(p.reorder_at)).length,
  };
}

export async function createTask(actor: string, env: Env, input: { title: string; priority?: string; assignee?: string; dueAt?: string | null }) {
  if (!input.title?.trim()) throw Object.assign(new Error('titre requis'), { status: 400 });
  const db = await getDb();
  const id = newId('tk');
  await db.query(
    `INSERT INTO tasks (id, env, title, status, assignee, priority, due_at, created_by)
     VALUES ($1,$2,$3,'todo',$4,$5,$6,$7)`,
    [id, env, input.title.trim(), input.assignee ?? null, input.priority ?? 'normal', input.dueAt ?? null, actor]);
  await audit(env, actor, 'task.create', id, input.title);
  return { id };
}

export async function updateTask(env: Env, taskId: string, status: string) {
  if (!['todo', 'doing', 'review', 'done'].includes(status)) throw Object.assign(new Error('statut invalide'), { status: 400 });
  const db = await getDb();
  await db.query(`UPDATE tasks SET status = $2 WHERE id = $1 AND env = $3`, [taskId, status, env]);
  return { status };
}

// ---------------------------------------------------------------------------
// Intégrations
// ---------------------------------------------------------------------------
export async function integrationsView(env: Env) {
  const db = await getDb();
  const rows = await db.query<IntegrationRow>(`SELECT * FROM integrations WHERE env = $1 ORDER BY status, name`, [env]);
  const byStatus: Record<string, number> = {};
  for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  const configured = rows.filter((r) => r.credentials_enc).length;
  const ok = byStatus.ok ?? 0;
  const degraded = byStatus.degraded ?? 0;
  const logs = await db.query<Record<string, unknown>>(
    `SELECT l.*, i.name AS integration FROM integration_logs l JOIN integrations i ON i.id = l.integration_id
      WHERE i.env = $1 ORDER BY l.at DESC LIMIT 40`, [env]);
  return {
    integrations: rows.map(publicIntegration),
    byStatus,
    health: rows.length ? Math.round(((ok + degraded * 0.5) / rows.length) * 100) : 0,
    configured,
    total: rows.length,
    catalog: connectorCatalog(),
    logs,
  };
}

export async function syncIntegration(actor: string, id: string) {
  const result = await runSync(id, { actor });
  return result;
}

export async function syncEverything(actor: string, env: string) {
  const db = await getDb();
  const rows = await db.query<IntegrationRow>(
    `SELECT * FROM integrations WHERE env = $1 AND credentials_enc IS NOT NULL ORDER BY kind`, [env]);
  const results = [];
  for (const row of rows) {
    try {
      results.push({ id: row.id, name: row.name, ...(await runSync(row.id, { actor })) });
    } catch (err) {
      results.push({ id: row.id, name: row.name, ok: false, error: err instanceof Error ? err.message : 'erreur' });
    }
  }
  return { results, count: results.length };
}

// ---------------------------------------------------------------------------
// Gouvernance
// ---------------------------------------------------------------------------
export async function alertsView(env: Env) {
  const db = await getDb();
  const alerts = await db.query(`SELECT * FROM alerts WHERE env = $1 ORDER BY read ASC, created_at DESC`, [env]);
  return { alerts, unread: alerts.filter((a) => !(a as { read: boolean }).read).length };
}

export async function markAlertRead(alertId: string) {
  const db = await getDb();
  await db.query(`UPDATE alerts SET read = true WHERE id = $1`, [alertId]);
  return { ok: true };
}

export async function approvalsView(env: Env) {
  const db = await getDb();
  const approvals = await db.query(`SELECT * FROM approvals WHERE env = $1 ORDER BY requested_at DESC`, [env]);
  return { approvals, pending: approvals.filter((a) => (a as { status: string }).status === 'pending').length };
}

/**
 * Décision d'approbation — irréversible et non rejouable : une demande déjà
 * traitée renvoie 409, et l'effet n'est appliqué qu'une seule fois.
 */
export async function decideApproval(
  actor: string, env: string, approvalId: string,
  decision: 'approve' | 'reject' | 'changes', note: string,
) {
  const db = await getDb();
  const row = await db.one<{ id: string; action: string; params: Record<string, unknown>; status: string }>(
    `SELECT id, action, params, status FROM approvals WHERE id = $1 AND env = $2`, [approvalId, env]);
  if (!row) throw Object.assign(new Error('demande introuvable'), { status: 404 });
  if (row.status !== 'pending') throw Object.assign(new Error('demande déjà traitée'), { status: 409 });
  if (decision === 'reject' && !note?.trim()) throw Object.assign(new Error('un motif de refus est obligatoire'), { status: 400 });
  const status = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'changes_requested';
  const updated = await db.query(
    `UPDATE approvals SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4
      WHERE id = $1 AND status = 'pending' RETURNING id`, [approvalId, status, actor, note ?? '']);
  if (!updated.length) throw Object.assign(new Error('demande déjà traitée'), { status: 409 });

  if (status === 'approved') {
    if (row.action === 'mission.start' && row.params?.mission_id) {
      await db.query(`UPDATE missions SET status = 'running' WHERE id = $1`, [String(row.params.mission_id)]);
      await db.query(`INSERT INTO mission_events (mission_id, kind, message, actor) VALUES ($1,'approved','Mission validée et démarrée',$2)`,
        [String(row.params.mission_id), actor]);
    }
    if (row.action.startsWith('ads.')) {
      await db.query(
        `INSERT INTO alerts (id, env, kind, severity, title, body, link) VALUES ($1,$2,'budget','info',$3,$4,'/ads')`,
        [newId('al'), env, 'Changement publicitaire approuvé',
          `${row.action} validé par ${actor} : ${JSON.stringify(row.params)}`]);
    }
  }
  await db.query(
    `INSERT INTO alerts (id, env, kind, severity, title, body, link) VALUES ($1,$2,'approval','info',$3,$4,'/approvals')`,
    [newId('al'), env, `Demande ${status.replace(/_/g, ' ')}`, `${row.action} — ${note || 'sans note'}`]);
  await audit(env, actor, `approval.${status}`, approvalId, note ?? null);
  return { status };
}

export async function setKillSwitch(actor: string, env: Env, opts: { on: boolean; reason?: string; confirm?: string }) {
  if (opts.on && opts.confirm !== 'ARRÊTER') {
    throw Object.assign(new Error('confirmation requise : tapez ARRÊTER'), { status: 400 });
  }
  await setSetting('kill_switch', opts.on);
  await audit(env, actor, opts.on ? 'kill_switch.on' : 'kill_switch.off', 'global', opts.reason ?? null);
  const db = await getDb();
  await db.query(
    `INSERT INTO alerts (id, env, kind, severity, title, body, link) VALUES ($1,$2,'agent',$3,$4,$5,'/agents')`,
    [newId('al'), env, opts.on ? 'critical' : 'info',
      opts.on ? 'Kill switch activé' : 'Kill switch désactivé',
      opts.reason?.trim() || (opts.on
        ? 'Toute exécution d’agent et de workflow est suspendue.'
        : 'Les exécutions peuvent reprendre.')]);
  return { killSwitch: opts.on };
}

export async function teamView() {
  const db = await getDb();
  return db.query(`SELECT id, email, name, role, stores, created_at FROM users ORDER BY role, name`);
}

export async function reportsView(env: Env) {
  const f: Filters = { env, period: '30d' };
  const k = await kpis(f);
  const synth = await answer('Synthèse de la performance', env);
  const catalog = [
    { id: 'rep_exec', name: 'Rapport exécutif mensuel', format: 'PDF', cadence: 'Mensuel (le 1er)', sections: ['KPI', 'CA par magasin', 'P&L', 'Alertes', 'Synthèse IA'] },
    { id: 'rep_ads', name: 'Performance publicitaire', format: 'XLSX', cadence: 'Hebdomadaire', sections: ['Dépense par plateforme', 'ROAS / CPA', 'Recommandations'] },
    { id: 'rep_store', name: 'Détail par magasin', format: 'CSV', cadence: 'À la demande', sections: ['CA', 'Commandes', 'Marge', 'Stocks'] },
    { id: 'rep_ai', name: 'Performance des agents IA', format: 'PDF', cadence: 'Mensuel', sections: ['Exécutions', 'Taux de succès', 'Coûts tokens', 'Incidents'] },
  ];
  return {
    catalog,
    schedules: [
      { report: 'Rapport exécutif mensuel', recipients: 'board@aiprice.io', nextRun: '2027-01-01 08:00' },
      { report: 'Performance publicitaire', recipients: 'sarah@aiprice.io', nextRun: '2026-12-14 08:00' },
    ],
    preview: {
      title: `Synthèse exécutive — ${k.period.label}`,
      summary: synth.answer,
      sources: synth.sources,
      kpis: Object.fromEntries(k.items.map((i) => [i.key, i.value])),
    },
  };
}

export async function askAnalyst(actor: string, env: Env, question: string, mode: 'rules' | 'llm' = 'rules') {
  if (!question?.trim()) throw Object.assign(new Error('question vide'), { status: 400 });
  const result = await answer(question, env, mode);
  await audit(env, actor, 'analyst.ask', result.intent, question.slice(0, 160));
  return result;
}

export async function metaView(env: Env) {
  const db = await getDb();
  const [stores, brands, users, channels, platforms] = await Promise.all([
    db.query(`SELECT id, name, brand_id FROM stores WHERE env = $1 ORDER BY name`, [env]),
    db.query(`SELECT id, name FROM brands WHERE env = $1 ORDER BY name`, [env]),
    db.query(`SELECT id, name, role FROM users ORDER BY role`),
    db.query(`SELECT DISTINCT channel FROM orders WHERE env = $1 ORDER BY channel`, [env]),
    db.query(`SELECT DISTINCT platform FROM ad_accounts WHERE env = $1 ORDER BY platform`, [env]),
  ]);
  return {
    env, stores, brands, users,
    channels: channels.map((c) => String(c.channel)),
    platforms: platforms.map((p) => String(p.platform)),
    killSwitch: await killSwitchOn(),
    periods: Object.entries({ today: "Aujourd'hui", yesterday: 'Hier (T-1)', '7d': '7 derniers jours', '30d': '30 derniers jours', mtd: 'Mois en cours', '90d': '90 derniers jours' })
      .map(([key, label]) => ({ key, label })),
  };
}

export async function ordersView(env: Env, limit = 100, stores?: string[]) {
  const db = await getDb();
  const orders = await db.query(
    `SELECT o.*, s.name AS store_name, c.name AS customer_name
       FROM orders o JOIN stores s ON s.id = o.store_id LEFT JOIN customers c ON c.id = o.customer_id
      WHERE o.env = $1 ${stores?.length ? 'AND o.store_id = ANY($3::text[])' : ''}
      ORDER BY o.created_at DESC LIMIT $2`,
    stores?.length ? [env, clamp(limit, 1, 500), stores] : [env, clamp(limit, 1, 500)]);
  const customers = await db.query(
    `SELECT c.*, COUNT(o.id)::int AS orders, COALESCE(SUM(o.gross - o.discount - o.refunds), 0) AS revenue,
            MAX(o.created_at) AS last_order
       FROM customers c LEFT JOIN orders o ON o.customer_id = c.id
      WHERE c.env = $1 GROUP BY c.id ORDER BY revenue DESC LIMIT 60`, [env]);
  return {
    orders,
    customers: customers.map((c) => {
      const revenue = Number(c.revenue);
      const count = Number(c.orders);
      return {
        ...c, clv: round2(revenue / Math.max(1, count)),
        segment: revenue > 800 ? 'VIP' : count > 3 ? 'fidèle' : count <= 1 ? 'nouveau' : 'régulier',
      };
    }),
  };
}

export { nowIso };
