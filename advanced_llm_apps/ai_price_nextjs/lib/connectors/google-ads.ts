/**
 * Connecteur Google Ads API (v20, REST + GAQL).
 *
 * Réel : OAuth2 « installed app » — `refresh_token` échangé contre un
 * `access_token` auprès de `oauth2.googleapis.com/token`, puis requêtes GAQL
 * `searchStream` sur `customer/{id}`. Le `developer-token` et le
 * `login-customer-id` (MCC) sont obligatoires.
 *
 * Les conversions sont lues dans `metrics.conversions` et la valeur dans
 * `metrics.conversions_value` : GAQL renvoie des décimales en chaînes, d'où le
 * parsing explicite. Un refresh token révoqué renvoie `invalid_grant` et le
 * statut `error` côté intégration — sans donnée inventée.
 */
import { createHash } from 'node:crypto';
import {
  Connector, ConnectorError, IntegrationConfig, PullResult, Secrets, TestResult,
  callJson, isoDaysAgo, sinceCursor,
} from './types';
import type { NormalizedAdMetric, NormalizedCampaign } from './types';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://googleads.googleapis.com/v20';

interface CachedToken { token: string; expiresAt: number }

/** Échange OAuth2 — erreurs applicatives Google (invalid_grant…) préservées. */
export async function exchangeRefreshToken(cfg: IntegrationConfig, secrets: Secrets, http: Fetcher): Promise<string> {
  const { client_id: clientId, client_secret: clientSecret } = secrets;
  if (!clientId || !clientSecret || !secrets.refresh_token) {
    throw new ConnectorError('client_id, client_secret et refresh_token requis', 400);
  }
  const key = `${clientId}:${createHash('sha256').update(clientSecret + ':' + secrets.refresh_token).digest('hex').slice(0, 16)}`;
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: secrets.refresh_token,
    grant_type: 'refresh_token',
  });
  let data: unknown;
  try {
    ({ data } = await callJson(http, TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    }));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code = /invalid_grant/.test(message) ? 'invalid_grant'
      : /invalid_client/.test(message) ? 'invalid_client'
      : /unauthorized_client/.test(message) ? 'unauthorized_client' : 'oauth_error';
    throw new ConnectorError(`OAuth Google : ${code}`, 401);
  }
  const payload = data as { access_token?: string; expires_in?: number; error?: string };
  if (!payload.access_token) {
    throw new ConnectorError(`OAuth Google : ${payload.error ?? 'access_token absent'}`, 401);
  }
  tokenCache.set(key, { token: payload.access_token, expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000 });
  return payload.access_token;
}
const tokenCache = new Map<string, CachedToken>();

/** Vide le cache d'access tokens (tests, ou après révocation d'un refresh token). */
export function resetTokenCache(): void {
  tokenCache.clear();
}

/** Échange le refresh token contre un access token (mis en cache par client_id+refresh). */
export async function accessToken(cfg: IntegrationConfig, secrets: Secrets, http: Fetcher = fetch): Promise<string> {
  return exchangeRefreshToken(cfg, secrets, http);
}

function customerId(cfg: IntegrationConfig): string {
  const id = String(cfg.customer_id ?? '').replace(/-/g, '');
  if (!/^\d{10}$/.test(id)) throw new ConnectorError('customer_id doit contenir 10 chiffres', 400);
  return id;
}

async function gaql(cfg: IntegrationConfig, secrets: Secrets, query: string, http: Fetcher) {
  const token = await accessToken(cfg, secrets, http);
  if (!secrets.developer_token) throw new ConnectorError('developer_token requis', 400);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'developer-token': secrets.developer_token,
    'Content-Type': 'application/json',
  };
  const login = String(cfg.login_customer_id ?? '').replace(/-/g, '');
  if (login) headers['login-customer-id'] = login;
  const { data, latencyMs } = await callJson(
    http,
    `${API}/customers/${customerId(cfg)}/googleAds:searchStream`,
    { method: 'POST', headers, body: JSON.stringify({ query }) },
  );
  return { data, latencyMs };
}

interface SearchChunk {
  results?: Array<{
    campaign?: { id?: string; name?: string; status?: string; advertisingChannelType?: string };
    campaignBudget?: { amountMicros?: string };
    segments?: { date?: string };
    metrics?: Record<string, string>;
    customer?: { currencyCode?: string };
  }>;
}

const micros = (v?: string) => (v ? Number(v) / 1_000_000 : 0);

export function mapGoogleRow(result: NonNullable<SearchChunk['results']>[number]): NormalizedAdMetric | null {
  const campaignId = result.campaign?.id;
  const day = result.segments?.date;
  if (!campaignId || !day) return null;
  const m = result.metrics ?? {};
  return {
    campaignRemoteId: campaignId,
    day,
    impressions: Number(m.impressions ?? 0) || 0,
    clicks: Number(m.clicks ?? 0) || 0,
    conversions: Math.round(Number(m.conversions ?? 0) || 0),
    spend: Math.round(micros(m.costMicros) * 100) / 100,
    revenue: Math.round((Number(m.conversionsValue ?? 0) || 0) * 100) / 100,
    currency: result.customer?.currencyCode,
  };
}

export const googleAdsConnector: Connector = {
  kind: 'google',
  label: 'Google Ads API',
  fields: [
    { name: 'customer_id', label: 'Customer ID', required: true, placeholder: '123-456-7890' },
    { name: 'login_customer_id', label: 'Login customer ID (MCC)', placeholder: '123-456-7890' },
    { name: 'client_id', label: 'OAuth client ID', secret: true, required: true },
    { name: 'client_secret', label: 'OAuth client secret', secret: true, required: true },
    { name: 'refresh_token', label: 'Refresh token', secret: true, required: true },
    { name: 'developer_token', label: 'Developer token', secret: true, required: true },
  ],

  async test(cfg, secrets, ctx): Promise<TestResult> {
    const http = ctx.http ?? fetch;
    try {
      const started = Date.now();
      const { data } = await gaql(cfg, secrets, 'SELECT customer.id, customer.descriptive_name, customer.currency_code FROM customer LIMIT 1', http);
      const latencyMs = Date.now() - started;
      const chunk = (Array.isArray(data) ? data[0] : data) as SearchChunk;
      const name = (chunk.results?.[0] as { customer?: { descriptiveName?: string; currencyCode?: string } })?.customer;
      return {
        ok: true,
        message: `Compte Google Ads « ${name?.descriptiveName ?? customerId(cfg)} » joignable (${name?.currencyCode ?? 'n/a'})`,
        latencyMs,
        details: { currency: name?.currencyCode },
      };
    } catch (err) {
      const e = err as ConnectorError;
      const hint = e.status === 401 ? 'refresh token révoqué ou client OAuth invalide'
        : e.status === 403 ? 'developer token non approuvé ou accès MCC manquant' : 'erreur API';
      return { ok: false, message: `${e.message} (${hint})`, latencyMs: 0 };
    }
  },

  async pull(cfg, secrets, cursor, ctx): Promise<PullResult> {
    const http = ctx.http ?? fetch;
    const out: PullResult = { records: { adCampaigns: [], adMetrics: [] }, cursor: { ...cursor }, calls: 0 };

    const campaignQuery = `SELECT campaign.id, campaign.name, campaign.status, campaign_budget.amount_micros
      FROM campaign WHERE campaign.status != 'REMOVED'`;
    const campaigns = await gaql(cfg, secrets, campaignQuery, http);
    out.calls += 1;
    const chunks = (Array.isArray(campaigns.data) ? campaigns.data : [campaigns.data]) as SearchChunk[];
    for (const chunk of chunks) {
      for (const r of chunk.results ?? []) {
        if (!r.campaign?.id) continue;
        out.records.adCampaigns!.push({
          remoteId: r.campaign.id,
          name: r.campaign.name ?? r.campaign.id,
          objective: r.campaign.advertisingChannelType,
          dailyBudget: micros(r.campaignBudget?.amountMicros),
          status: (r.campaign.status ?? 'unknown').toLowerCase(),
        } satisfies NormalizedCampaign);
      }
    }

    const since = sinceCursor(cursor, 'metrics', isoDaysAgo(30));
    const until = new Date().toISOString().slice(0, 10);
    const metricsQuery = `SELECT campaign.id, segments.date, metrics.impressions, metrics.clicks,
        metrics.cost_micros, metrics.conversions, metrics.conversions_value
      FROM campaign WHERE segments.date BETWEEN '${since}' AND '${until}'`;
    const metrics = await gaql(cfg, secrets, metricsQuery, http);
    out.calls += 1;
    const metricChunks = (Array.isArray(metrics.data) ? metrics.data : [metrics.data]) as SearchChunk[];
    let newest = since;
    for (const chunk of metricChunks) {
      for (const r of chunk.results ?? []) {
        const mapped = mapGoogleRow(r);
        if (!mapped) continue;
        out.records.adMetrics!.push(mapped);
        if (mapped.day > newest) newest = mapped.day;
      }
    }
    out.cursor.metrics = newest;
    return out;
  },

  async push(cfg, secrets, payload, ctx) {
    const http = ctx.http ?? fetch;
    if (String(payload.kind) === 'campaign_status') {
      const budgetId = String(payload.budget_resource ?? '');
      if (!budgetId) throw new ConnectorError('budget_resource requis (customers/{id}/campaignBudgets/{id})', 400);
      const token = await accessToken(cfg, secrets, http);
      const { data } = await callJson(http, `${API}/customers/${customerId(cfg)}/campaignBudgets:mutate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'developer-token': String(secrets.developer_token),
          'Content-Type': 'application/json',
          ...(cfg.login_customer_id ? { 'login-customer-id': String(cfg.login_customer_id).replace(/-/g, '') } : {}),
        },
        body: JSON.stringify({
          operations: [{ update: { resourceName: budgetId, amountMicros: String(Math.round(Number(payload.amount ?? 0) * 1_000_000)) }, updateMask: 'amount_micros' }],
        }),
      });
      return { ok: true, message: 'Budget de campagne mis à jour', response: data };
    }
    throw new ConnectorError(`action Google Ads inconnue : ${String(payload.kind)}`, 400);
  },
};

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
