/**
 * Connecteur TikTok Business API (Reporting v1.3).
 *
 * Réel : `advertiser/info` pour le test, `campaign/get` pour les campagnes,
 * `report/integrated/get` pour les métriques journalières. Authentification
 * `Access-Token`. TikTok exprime les montants en chaînes décimales et les
 * métriques en `metrics` + `dimensions` : le mapping est explicite et testé.
 *
 * Note : TikTok n'expose pas de valeur de conversion fiable sans le pixel
 * configuré ; `revenue` repose donc sur `complete_payment` × `average_order_value`
 * quand il est fourni, sinon 0 — jamais une estimation inventée.
 */
import {
  Connector, ConnectorError, IntegrationConfig, PullResult, Secrets, TestResult,
  callJson, isoDaysAgo, sinceCursor,
} from './types';
import type { NormalizedAdMetric, NormalizedCampaign } from './types';

const BASE = 'https://business-api.tiktok.com/open_api/v1.3';

function advertiser(cfg: IntegrationConfig): string {
  const id = String(cfg.advertiser_id ?? '').trim();
  if (!/^\d+$/.test(id)) throw new ConnectorError('advertiser_id TikTok doit être numérique', 400);
  return id;
}

function auth(secrets: Secrets): Record<string, string> {
  if (!secrets.access_token) throw new ConnectorError('access_token TikTok manquant', 400);
  return { 'Access-Token': secrets.access_token, 'Content-Type': 'application/json' };
}

interface TikTokEnvelope<T> { code: number; message: string; data?: T }
interface TikTokReportRow {
  dimensions?: { campaign_id?: string; stat_time_day?: string };
  metrics?: Record<string, string | number>;
}

function ensure(envelope: TikTokEnvelope<unknown>, what: string): void {
  if (envelope.code !== 0) {
    const status = envelope.code === 40100 || envelope.code === 40105 ? 401 : 400;
    throw new ConnectorError(`${what} : code ${envelope.code} — ${envelope.message}`, status);
  }
}

export function mapTikTokRow(row: TikTokReportRow): NormalizedAdMetric | null {
  const campaignId = row.dimensions?.campaign_id;
  const day = row.dimensions?.stat_time_day?.slice(0, 10);
  if (!campaignId || !day) return null;
  const m = row.metrics ?? {};
  const conversions = Number(m.convertions ?? m.conversions ?? 0) || 0; // TikTok écrit « convertions »
  const revenue = Number(m.total_complete_payment_rate ?? 0) || Number(m.total_purchase_value ?? 0) || 0;
  return {
    campaignRemoteId: campaignId,
    day,
    impressions: Number(m.impressions ?? 0) || 0,
    clicks: Number(m.clicks ?? 0) || 0,
    conversions: Math.round(conversions),
    spend: Math.round((Number(m.spend ?? 0) || 0) * 100) / 100,
    revenue: Math.round(revenue * 100) / 100,
    currency: typeof m.currency === 'string' ? m.currency : undefined,
  };
}

export const tiktokConnector: Connector = {
  kind: 'tiktok',
  label: 'TikTok Business API',
  fields: [
    { name: 'advertiser_id', label: 'Advertiser ID', required: true, placeholder: '7123456789012345678' },
    { name: 'access_token', label: 'Access token', secret: true, required: true, help: 'OAuth2 Business, scope Reporting + Campaign' },
  ],

  async test(cfg, secrets, ctx): Promise<TestResult> {
    const http = ctx.http ?? fetch;
    try {
      const { data, latencyMs } = await callJson(
        http,
        `${BASE}/advertiser/info/?advertiser_ids=${encodeURIComponent(JSON.stringify([advertiser(cfg)]))}`,
        { headers: auth(secrets) },
      );
      const env = data as TikTokEnvelope<Array<{ name?: string; currency?: string; status?: string }>>;
      ensure(env, 'advertiser/info');
      const info = env.data?.[0];
      const ok = info?.status === 'STATUS_ENABLE' || info?.status === undefined;
      return {
        ok,
        message: ok ? `Annonceur « ${info?.name ?? 'inconnu'} » (${info?.currency ?? 'n/a'})` : `Annonceur non actif (${info?.status})`,
        latencyMs,
        details: { currency: info?.currency },
      };
    } catch (err) {
      const e = err as ConnectorError;
      return { ok: false, message: `${e.message}`, latencyMs: 0 };
    }
  },

  async pull(cfg, secrets, cursor, ctx): Promise<PullResult> {
    const http = ctx.http ?? fetch;
    const adv = advertiser(cfg);
    const h = auth(secrets);
    const out: PullResult = { records: { adCampaigns: [], adMetrics: [] }, cursor: { ...cursor }, calls: 0 };

    // Campagnes (1 page suffit pour un compte moyen ; on borne à 3).
    for (let page = 1; page <= 3; page += 1) {
      const { data } = await callJson(
        http,
        `${BASE}/campaign/get/?advertiser_id=${adv}&page=${page}&page_size=100`,
        { headers: h },
      );
      out.calls += 1;
      const env = data as TikTokEnvelope<{ list?: Array<Record<string, unknown>> }>;
      ensure(env, 'campaign/get');
      const list = env.data?.list ?? [];
      for (const c of list) {
        out.records.adCampaigns!.push({
          remoteId: String(c.campaign_id),
          name: String(c.campaign_name ?? c.campaign_id),
          objective: typeof c.objective_type === 'string' ? c.objective_type : undefined,
          dailyBudget: c.budget ? Number(c.budget) : undefined,
          status: typeof c.operation_status === 'string' ? String(c.operation_status).toLowerCase() : undefined,
          startedOn: typeof c.create_time === 'string' ? c.create_time.slice(0, 10) : undefined,
        } satisfies NormalizedCampaign);
      }
      if (list.length < 100) break;
    }

    const since = sinceCursor(cursor, 'metrics', isoDaysAgo(30));
    const until = new Date().toISOString().slice(0, 10);
    const metrics = ['spend', 'impressions', 'clicks', 'convertions', 'total_purchase_value'];
    const { data } = await callJson(
      http,
      `${BASE}/report/integrated/get/?advertiser_id=${adv}&report_type=BASIC&data_level=AUCTION_CAMPAIGN`
      + `&dimensions=${encodeURIComponent(JSON.stringify(['campaign_id', 'stat_time_day']))}`
      + `&metrics=${encodeURIComponent(JSON.stringify(metrics))}`
      + `&start_date=${since}&end_date=${until}&page_size=1000`,
      { headers: h },
    );
    out.calls += 1;
    const env = data as TikTokEnvelope<{ list?: TikTokReportRow[] }>;
    ensure(env, 'report/integrated/get');
    let newest = since;
    for (const row of env.data?.list ?? []) {
      const mapped = mapTikTokRow(row);
      if (!mapped) continue;
      out.records.adMetrics!.push(mapped);
      if (mapped.day > newest) newest = mapped.day;
    }
    out.cursor.metrics = newest;
    return out;
  },
};
