/**
 * Contrat commun à tous les connecteurs.
 *
 * Chaque connecteur implémente trois opérations, testables hors ligne via un
 * `fetch` injecté (voir `tests/connectors.test.ts`) :
 *   - `test(cfg, http)`   : vérifie que les credentials répondent réellement ;
 *   - `pull(env, cfg, cursor, http)` : récupération **incrémentale** depuis
 *     `cursor` (aucun re-téléchargement complet, coût API maîtrisé) ;
 *   - `push?(env, cfg, payload, http)` : action sortante, toujours soumise à
 *     approbation quand elle modifie un budget ou un prix.
 *
 * Aucune requête réseau n'est effectuée à l'import du module : les handlers
 * d'API injectent `fetch`, et les tests injectent un faux transport.
 */
import type { Env } from '../env';

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface ConnectorContext {
  env: Env;
  storeId?: string;
  http?: Fetcher;
}

export interface IntegrationConfig {
  /** Champs publics, renvoyés au client (jamais un secret). */
  [key: string]: string | number | boolean | undefined;
}

export interface Secrets {
  [key: string]: string;
}

export interface Records {
  orders?: NormalizedOrder[];
  products?: NormalizedProduct[];
  adMetrics?: NormalizedAdMetric[];
  adCampaigns?: NormalizedCampaign[];
  customers?: NormalizedCustomer[];
}

export interface NormalizedOrder {
  remoteId: string;
  createdAt: string;
  status: string;
  channel: string;
  currency: string;
  gross: number;
  discount: number;
  refunds: number;
  shipping: number;
  tax: number;
  cogs: number;
  customer?: { remoteId: string; email?: string | null; name?: string | null; country?: string | null };
  items: Array<{ remoteProductId?: string | null; sku: string; name?: string; qty: number; unitPrice: number; unitCost?: number }>;
}

export interface NormalizedProduct {
  remoteId: string;
  sku: string;
  name: string;
  price: number;
  cost?: number;
  stock: number;
}

export interface NormalizedCustomer {
  remoteId: string;
  email?: string | null;
  name?: string | null;
  country?: string | null;
  createdAt?: string;
}

export interface NormalizedCampaign {
  remoteId: string;
  name: string;
  objective?: string;
  dailyBudget?: number;
  status?: string;
  startedOn?: string;
}

export interface NormalizedAdMetric {
  campaignRemoteId: string;
  day: string;
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
  revenue: number;
  currency?: string;
}

export interface TestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  details?: Record<string, unknown>;
}

export interface PullResult {
  records: Records;
  cursor: Record<string, unknown>;
  /** Nombre d'appels API consommés — remonté dans integration_logs. */
  calls: number;
  warnings?: string[];
}

export interface Connector {
  kind: string;
  label: string;
  /** Champs de configuration attendus (formulaire + validation). */
  fields: Array<{ name: string; label: string; secret?: boolean; required?: boolean; placeholder?: string; help?: string }>;
  test(cfg: IntegrationConfig, secrets: Secrets, ctx: ConnectorContext): Promise<TestResult>;
  pull(cfg: IntegrationConfig, secrets: Secrets, cursor: Record<string, unknown>, ctx: ConnectorContext): Promise<PullResult>;
  push?(cfg: IntegrationConfig, secrets: Secrets, payload: Record<string, unknown>, ctx: ConnectorContext): Promise<{ ok: boolean; message: string; response?: unknown }>;
}

export class ConnectorError extends Error {
  status: number;
  retryAfter?: number;
  constructor(message: string, status = 502, retryAfter?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export const DEFAULT_TIMEOUT_MS = 15000;

/** Code d'erreur applicatif : {error:{code}} (Meta), {code} (TikTok/Google). */
export function extractProviderCode(data: unknown): string | number | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as { error?: { code?: number | string }; code?: number | string };
  if (obj.error && typeof obj.error === 'object' && obj.error.code !== undefined) return obj.error.code;
  if (obj.code !== undefined && Number(obj.code) !== 0) return obj.code;
  return null;
}

/** Appel HTTP borné (timeout + parsing d'erreur homogène). */
export async function callJson(
  http: Fetcher,
  url: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ data: unknown; status: number; latencyMs: number; headers: Headers }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await http(url, { ...init, signal: controller.signal });
    const latencyMs = Date.now() - started;
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    if (!res.ok) {
      const retry = Number(res.headers.get('retry-after') ?? '');
      const detail = typeof data === 'object' && data !== null
        ? JSON.stringify(data).slice(0, 300)
        : String(data).slice(0, 300);
      // Les API renvoient un code applicatif distinct du statut HTTP (Meta 190, TikTok 40105…)
      const providerCode = extractProviderCode(data);
      const suffix = providerCode ? ` (code ${providerCode})` : '';
      throw new ConnectorError(`HTTP ${res.status} — ${detail || res.statusText}${suffix}`, res.status, Number.isFinite(retry) ? retry : undefined);
    }
    return { data, status: res.status, latencyMs, headers: res.headers };
  } catch (err) {
    if (err instanceof ConnectorError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new ConnectorError(`appel réseau impossible : ${message}`, 502);
  } finally {
    clearTimeout(timer);
  }
}

/** Curseur incrémental minimal : on ne redemande que ce qui a changé. */
export function sinceCursor(cursor: Record<string, unknown>, key: string, fallbackIso: string): string {
  const value = cursor[key];
  return typeof value === 'string' && value ? value : fallbackIso;
}

export function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}
