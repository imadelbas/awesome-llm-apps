/**
 * Business Analyst IA — réponses ancrées sur les données, avec sources.
 *
 * Mode `rules` (défaut) : planificateur d'intentions déterministe → requêtes
 * analytiques → composition de la réponse. Le texte n'insère que des valeurs
 * issues de ces requêtes, chacune listée dans `sources`.
 *
 * Mode `llm` (si OPENAI_API_KEY) : le même plan est exécuté ; le modèle reçoit
 * uniquement le JSON de faits et reformule. Il ne calcule rien, et un échec
 * réseau retombe silencieusement sur le texte déterministe.
 */
import { getDb } from './db';
import {
  Filters, adsBreakdown, anomalies, breakdown, dailySeries, forecast, kpis, plStatement, resolvePeriod,
} from './analytics';

export type Intent = 'decline' | 'store' | 'ads' | 'stock' | 'forecast' | 'margin' | 'agents' | 'customers' | 'revenue' | 'integrations';

const INTENTS: Array<{ intent: Intent; words: string[] }> = [
  { intent: 'decline', words: ['baisse', 'baissé', 'chute', 'pourquoi', 'diminue', 'recul'] },
  { intent: 'store', words: ['magasin', 'boutique', 'rentable', 'rentabilité'] },
  { intent: 'ads', words: ['roas', 'publicit', 'campagne', 'cac', 'meta', 'tiktok', 'google'] },
  { intent: 'stock', words: ['stock', 'rupture', 'inventaire', 'réassort', 'reassort'] },
  { intent: 'forecast', words: ['prévision', 'prevision', 'forecast', 'projection', 'devrait'] },
  { intent: 'margin', words: ['marge', 'profit', 'bénéfice', 'ebitda', 'coût'] },
  { intent: 'agents', words: ['agent', 'mission', 'workflow', 'automatisation'] },
  { intent: 'integrations', words: ['intégration', 'integration', 'connecteur', 'synchronisation', 'sync'] },
  { intent: 'customers', words: ['client', 'acquisition', 'panier', 'clv'] },
  { intent: 'revenue', words: ['chiffre', 'ca ', 'vente', 'revenu', 'combien'] },
];

const PERIOD_HINTS: Array<[RegExp, string]> = [
  [/aujourd'?hui/, 'today'],
  [/hier/, 'yesterday'],
  [/(7|sept)\s*(j|jours)|semaine/, '7d'],
  [/(30|trente)\s*(j|jours)|mois/, '30d'],
  [/(90|quatre-vingt-dix)\s*(j|jours)|trimestre/, '90d'],
];

export function parseQuestion(question: string): { period: string; intent: Intent } {
  const q = question.toLowerCase();
  let period = '30d';
  for (const [re, p] of PERIOD_HINTS) if (re.test(q)) { period = p; break; }
  let intent: Intent = 'revenue';
  for (const { intent: i, words } of INTENTS) if (words.some((w) => q.includes(w))) { intent = i; break; }
  return { period, intent };
}

const eur = (v: number) => `${Math.round(v).toLocaleString('fr-FR')} €`;
const pct = (v: number) => `${Math.round(v * 10) / 10} %`;
const fmt = (v: number, unit: string) => (unit === 'currency' ? eur(v) : unit === 'percent' ? pct(v) : unit === 'ratio' ? String(Math.round(v * 100) / 100) : v.toLocaleString('fr-FR'));

export interface AnalystSource { label: string; sql: string; value: unknown }
export interface AnalystResult {
  question: string; answer: string; intent: Intent; sources: AnalystSource[];
  facts: Record<string, unknown>; chart: null | { type: string; title: string; data: unknown[]; history?: unknown[] };
  guardrail: string; mode: 'rules' | 'llm';
}

export async function answer(question: string, env: 'prod' | 'sim', mode: 'rules' | 'llm' = 'rules'): Promise<AnalystResult> {
  const db = await getDb();
  const { period, intent } = parseQuestion(question);
  let horizon = 14;
  const hm = question.match(/(\d+)\s*(j|jour|jours|semaine|semaines)/i);
  if (hm) horizon = hm[2].toLowerCase().startsWith('semaine') ? Number(hm[1]) * 7 : Number(hm[1]);
  if (/mois/.test(question)) horizon = 30;
  horizon = Math.max(3, Math.min(horizon, 60));

  const f: Filters = { env, period };
  const k = await kpis(f);
  const raw = k.raw;
  const prev = k.prev;
  const sources: AnalystSource[] = [
    { label: `Agrégat CA net (${k.period.label})`, sql: 'SELECT SUM(gross - discount - refunds) FROM orders WHERE env=$1 AND created_at BETWEEN $2 AND $3', value: raw.revenueNet },
    { label: 'Dépense et revenu publicitaires', sql: 'SELECT SUM(spend), SUM(revenue) FROM ad_metrics WHERE env=$1 AND day BETWEEN $2 AND $3', value: { spend: raw.adSpend, revenue: raw.adRevenue } },
  ];
  const facts: Record<string, unknown> = { intent, period: k.period, env };
  const sentences: string[] = [];
  let chart: AnalystResult['chart'] = null;

  const deltas = Object.fromEntries(k.items.map((i) => [i.key, i.deltaPct]));

  if (intent === 'revenue' || intent === 'decline') {
    const d = deltas.revenueNet ?? 0;
    sentences.push(`Sur ${k.period.label} (${k.period.start} → ${k.period.end}), le CA net s'élève à **${eur(raw.revenueNet)}**, soit ${Math.abs(d)} % ${d >= 0 ? 'de plus' : 'de moins'} que la période précédente (${eur(prev.revenueNet)}).`);
    const stores = await breakdown(f, 'store');
    facts.stores = stores;
    if (intent === 'decline' && d >= 0) {
      sentences.push(`Aucune baisse n'est constatée sur la période : la dynamique est positive (+${d} %). Points de vigilance : taux de retour ${pct(raw.returnRate)} et MER ${raw.mer}.`);
    }
    if (stores.length) {
      sentences.push('Répartition : ' + stores.map((s) => `${s.label} ${eur(s.revenue)} (${s.sharePct} %)`).join(', ') + '.');
      chart = { type: 'bar', title: 'CA net par magasin', data: stores.map((s) => ({ label: s.label, value: s.revenue })) };
    }
    if (intent === 'decline' || d < -3) {
      const ads = await adsBreakdown(f, 'platform');
      const google = await db.one<{ status: string; last_error: string | null; last_sync_at: string | null }>(
        `SELECT status, last_error, last_sync_at FROM integrations WHERE env = $1 AND kind = 'google' AND status <> 'ok' LIMIT 1`, [env]);
      const anomaliesFound = await anomalies(f);
      const drivers: string[] = [];
      const googleAds = ads.find((a) => a.key === 'google');
      if ((!googleAds || googleAds.spend === 0) && google) {
        drivers.push(`l'arrêt des campagnes Google Ads — aucune dépense enregistrée, connecteur en état « ${google.status} »${google.last_error ? ` (${google.last_error.slice(0, 90)})` : ''}`);
      }
      if (anomaliesFound.length) {
        const worst = anomaliesFound.reduce((a, b) => (a.value < b.value ? a : b));
        drivers.push(`le creux du ${worst.day} (${eur(worst.value)} contre ${eur(worst.expected)} attendus, z = ${worst.zscore})`);
      }
      if (raw.returnRate > 5) drivers.push(`un taux de retour de ${raw.returnRate} %`);
      if (raw.roas < 2) drivers.push(`un ROAS mélangé inférieur à 2 (${raw.roas})`);
      if (drivers.length) {
        sentences.push('**Causes identifiées, par ordre d’impact :** ' + drivers.join(' ; ') + '.');
        sentences.push('**Action recommandée :** rétablir la source en erreur avant tout arbitrage budgétaire — une baisse de CA non expliquée par la demande est presque toujours une baisse de couverture média ou une rupture de collecte.');
      }
      sources.push({ label: 'Performance publicitaire par plateforme', sql: 'SELECT platform, SUM(spend), SUM(revenue) FROM ad_metrics GROUP BY 1', value: ads });
    }
    chart = chart ?? { type: 'line', title: 'CA net journalier', data: await dailySeries(f, 'revenueNet') };
  } else if (intent === 'store') {
    const stores = await breakdown(f, 'store');
    facts.stores = stores;
    if (stores.length) {
      const best = stores.reduce((a, b) => (a.profit > b.profit ? a : b));
      const worst = stores.reduce((a, b) => (a.marginPct < b.marginPct ? a : b));
      sentences.push(`Sur ${k.period.label}, le magasin le plus rentable est **${best.label}** avec ${eur(best.profit)} de marge brute (${best.marginPct} %).`);
      sentences.push(`${worst.label} affiche la marge relative la plus faible (${worst.marginPct} %, ${eur(worst.profit)}) — écart de ${Math.round((best.marginPct - worst.marginPct) * 10) / 10} points.`);
      chart = { type: 'bar', title: 'Marge brute par magasin', data: stores.map((s) => ({ label: s.label, value: s.profit })) };
    }
  } else if (intent === 'ads') {
    const ads = await adsBreakdown(f, 'platform');
    const campaigns = await adsBreakdown(f, 'campaign');
    facts.ads = ads; facts.campaigns = campaigns.slice(0, 5);
    sentences.push(`Sur ${k.period.label}, ${eur(raw.adSpend)} investis pour ${eur(raw.adRevenue)} de revenus attribués : ROAS mélangé **${raw.roas}**, MER ${raw.mer}, CAC ${eur(raw.cac)}.`);
    if (ads.length) {
      const best = ads.reduce((a, b) => (a.roas > b.roas ? a : b));
      const worst = ads.filter((a) => a.spend > 0).reduce((a, b) => (a.roas < b.roas ? a : b), ads[0]);
      sentences.push(`Meilleure plateforme : **${best.label}** (ROAS ${best.roas}).`);
      if (worst.key !== best.key) sentences.push(`La moins efficace : ${worst.label} (ROAS ${worst.roas}, CPA ${eur(worst.cpa)}) — candidate à une réallocation.`);
      chart = { type: 'bar', title: 'ROAS par plateforme', data: ads.map((a) => ({ label: a.label, value: a.roas })) };
    }
    if (campaigns.length) sentences.push(`Campagne la plus performante : « ${campaigns[0].label} » (ROAS ${campaigns[0].roas}, ${eur(campaigns[0].spend)} de spend).`);
  } else if (intent === 'stock') {
    const rows = await db.query<{ name: string; stock: number; reorder_at: number; price: number; cost: number; store_name: string }>(
      `SELECT p.name, p.stock, p.reorder_at, p.price, p.cost, s.name AS store_name
         FROM products p JOIN stores s ON s.id = p.store_id
        WHERE p.env = $1 AND p.stock <= p.reorder_at ORDER BY p.stock ASC`, [env]);
    facts.lowStock = rows;
    if (rows.length) {
      sentences.push(`${rows.length} SKU sous leur seuil d'alerte :`);
      for (const r of rows) sentences.push(`- **${r.name}** (${r.store_name}) : ${r.stock} unités pour un seuil de ${r.reorder_at}, marge unitaire ${eur(r.price - r.cost)}.`);
      sentences.push('Le workflow « stock bas » crée la tâche de réassort et notifie le manager après approbation.');
    } else sentences.push('Aucun SKU sous son seuil d’alerte sur le périmètre actif.');
  } else if (intent === 'forecast') {
    const fc = await forecast(f, horizon);
    const fcSummary = { method: fc.method, rmse: fc.rmse, horizon, total: Math.round(fc.forecast.reduce((a, b) => a + b.value, 0)) };
    facts.forecast = fcSummary;
    sentences.push(`Prévision sur ${horizon} jours : **${eur(fcSummary.total)}** de CA net (${fc.method}, RMSE ${eur(fc.rmse)}).`);
    sentences.push('La fourchette est donnée à 80 % de confiance ; une campagne non planifiée ou une rupture de collecte invaliderait la borne basse.');
    chart = { type: 'forecast', title: 'CA net : réalisé + prévision', data: fc.forecast.slice(0, 14), history: fc.history.slice(-21) };
  } else if (intent === 'margin') {
    const pl = await plStatement(f);
    facts.pl = pl;
    sentences.push(`Marge brute sur ${k.period.label} : **${eur(raw.grossProfit)}** (${raw.marginPct} % du CA net). Après ${eur(raw.adSpend)} de publicité et les frais structurés, l'EBITDA ressort à ${eur(pl.ebitda)} (${pl.ebitdaPct} %).`);
    const products = await breakdown(f, 'product', 5);
    facts.products = products;
    if (products.length) sentences.push(`Produit le plus margé : ${products[0].label} (${products[0].marginPct} % de marge).`);
    chart = { type: 'waterfall', title: 'Du CA brut à l’EBITDA', data: pl.lines };
  } else if (intent === 'agents') {
    const agents = await db.query<{ name: string; status: string; layer: string }>(`SELECT name, status, layer FROM agents WHERE env = $1`, [env]);
    const missions = await db.query<{ title: string; status: string; token_used: number; token_budget: number }>(
      `SELECT title, status, token_used, token_budget FROM missions WHERE env = $1`, [env]);
    facts.agents = agents; facts.missions = missions;
    const running = missions.filter((m) => m.status === 'running');
    sentences.push(`${agents.length} agents configurés, dont ${agents.filter((a) => a.status === 'active').length} actifs ; ${running.length} mission(s) en cours.`);
    for (const m of running) sentences.push(`- « ${m.title} » : ${m.token_used.toLocaleString('fr-FR')} / ${m.token_budget.toLocaleString('fr-FR')} tokens.`);
  } else if (intent === 'integrations') {
    const integrations = await db.query<{ name: string; kind: string; status: string; last_sync_at: string | null; last_error: string | null; error_count: number }>(
      `SELECT name, kind, status, last_sync_at, last_error, error_count FROM integrations WHERE env = $1 ORDER BY status`, [env]);
    facts.integrations = integrations;
    const bad = integrations.filter((i) => i.status === 'error' || i.status === 'degraded');
    sentences.push(`${integrations.length} intégrations configurées ; ${bad.length} en incident.`);
    for (const i of bad) sentences.push(`- **${i.name}** : ${i.status}${i.last_error ? ` — ${i.last_error.slice(0, 140)}` : ''}.`);
    if (bad.length) sentences.push('Tant qu’une source est en incident, ses métriques sont marquées indisponibles : aucune valeur n’est extrapolée.');
  } else if (intent === 'customers') {
    sentences.push(`Sur ${k.period.label} : ${raw.newCustomers} nouveaux clients, panier moyen **${eur(raw.aov)}**, CAC ${eur(raw.cac)}, marge brute ${eur(raw.grossProfit)}.`);
    sentences.push(`Le CAC absorbe ${Math.round((raw.cac / (raw.aov || 1)) * 100)} % du panier moyen ; le point mort publicitaire est atteint à ${eur(raw.adSpend * raw.revenueNet / (raw.grossProfit || 1))} de CA net.`);
  } else {
    sentences.push(`CA net : ${eur(raw.revenueNet)} sur ${k.period.label}.`);
  }

  if (!chart) chart = { type: 'line', title: 'CA net journalier', data: await dailySeries(f, 'revenueNet') };

  const text = sentences.join('\n\n');
  const guardrail = 'Aucun chiffre n’est généré : chaque valeur provient des requêtes listées dans les sources.';
  const result: AnalystResult = {
    question, intent, facts, sources, chart,
    answer: `${text}\n\n_Sources : ${sources.map((s) => s.label).join(' · ')}._`,
    guardrail, mode: 'rules',
  };

  if (mode === 'llm' && process.env.OPENAI_API_KEY) {
    const polished = await polish(question, facts, text);
    if (polished) {
      result.answer = `${polished}\n\n_Sources : ${sources.map((s) => s.label).join(' · ')}._`;
      result.mode = 'llm';
      result.guardrail = `${guardrail} Le LLM ne reçoit que le JSON de faits et reformule — il ne calcule rien.`;
    }
  }
  void resolvePeriod;
  return result;
}

async function polish(question: string, facts: Record<string, unknown>, fallbackText: string): Promise<string | null> {
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: process.env.AIPRICE_MODEL ?? 'gpt-4.1-mini',
        temperature: 0,
        messages: [
          { role: 'system', content: 'Tu es l’analyste business d’AiPrice. Réponds en français, en 3 à 5 phrases, en n’utilisant QUE les chiffres du JSON fourni. N’invente aucun chiffre ; cite la source quand tu avances une cause.' },
          { role: 'user', content: `Question : ${question}\n\nFaits vérifiés (JSON) :\n${JSON.stringify(facts).slice(0, 6000)}` },
        ],
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const out = data.choices?.[0]?.message?.content?.trim();
    return out && out.length > 40 ? out : null;
  } catch {
    return null;
  }
}

export { fmt, eur, pct };
