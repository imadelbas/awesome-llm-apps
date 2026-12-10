/**
 * Connecteur Meta Marketing API (Graph API v23.0).
 *
 * Réel : `act_<id>/campaigns` puis `act_<id>/insights` avec `time_increment=1`,
 * pagination par `paging.next`, sync incrémentale par `date_preset` + curseur
 * de journée. Les conversions proviennent de `actions` (`purchase` /
 * `offsite_conversion.fb_pixel_purchase`) et la valeur de
 * `action_values` — c'est le mapping à documenter pour l'attribution.
 */
import {
  Connector, ConnectorError, IntegrationConfig, PullResult, Secrets, TestResult,
  callJson, isoDaysAgo, sinceCursor,
} from './types';
import type { NormalizedAdMetric, NormalizedCampaign } from './types';

const GRAPH = 'https://graph.facebook.com/v23.0';

function accountPath(cfg: IntegrationConfig): string {
  const raw = String(cfg.ad_account_id ?? '').trim();
  if (!raw) throw new ConnectorError('ad_account_id requis (act_…)', 400);
  return raw.startsWith('act_') ? raw : `act_${raw}`;
}

function checkToken(secrets: Secrets): string {
  if (!secrets.access_token) throw new ConnectorError('access_token Meta manquant', 400);
  return secrets.access_token;
}

function actionValue(entries: unknown, types: string[]): number {
  if (!Array.isArray(entries)) return 0;
  for (const t of types) {
    const found = entries.find((e) => (e as { action_type?: string }).action_type === t) as { value?: string } | undefined;
    if (found?.value) return Number(found.value) || 0;
  }
  return 0;
}

export function mapInsights(row: Record<string, unknown>, campaignRemoteId: string): NormalizedAdMetric {
  const spend = Number(row.spend ?? 0) || 0;
  return {
    campaignRemoteId,
    day: String(row.date_start ?? ''),
    impressions: Number(row.impressions ?? 0) || 0,
    clicks: Number(row.clicks ?? 0) || 0,
    conversions: actionValue(row.actions, ['purchase', 'offsite_conversion.fb_pixel_purchase', 'omni_purchase']),
    spend: Math.round(spend * 100) / 100,
    revenue: Math.round(actionValue(row.action_values, ['purchase', 'offsite_conversion.fb_pixel_purchase', 'omni_purchase']) * 100) / 100,
    currency: typeof row.account_currency === 'string' ? row.account_currency : undefined,
  };
}

export const metaConnector: Connector = {
  kind: 'meta',
  label: 'Meta Marketing API',
  fields: [
    { name: 'ad_account_id', label: 'Ad account', required: true, placeholder: 'act_1234567890' },
    { name: 'access_token', label: 'Access token (system user)', secret: true, required: true, placeholder: 'EAAG…', help: 'Permissions : ads_read, ads_management' },
    { name: 'api_version', label: 'Version API', placeholder: 'v23.0' },
  ],

  async test(cfg, secrets, ctx): Promise<TestResult> {
    const http = ctx.http ?? fetch;
    const token = checkToken(secrets);
    try {
      const { data, latencyMs } = await callJson(
        http,
        `${GRAPH}/${accountPath(cfg)}?fields=name,account_status,currency&access_token=${encodeURIComponent(token)}`,
      );
      const info = data as { name?: string; account_status?: number; currency?: string };
      const active = info.account_status === 1;
      return {
        ok: active,
        message: active
          ? `Compte « ${info.name} » actif (${info.currency})`
          : `Compte « ${info.name ?? 'inconnu'} » non actif (account_status=${info.account_status})`,
        latencyMs,
        details: { currency: info.currency },
      };
    } catch (err) {
      const e = err as ConnectorError;
      const hint = /\b190\b/.test(e.message) || e.status === 190 ? 'token invalide ou expiré (code OAuth 190)' : e.status === 403 ? 'permission ads_read manquante' : 'erreur Graph API';
      return { ok: false, message: `${e.message} (${hint})`, latencyMs: 0 };
    }
  },

  async pull(cfg, secrets, cursor, ctx): Promise<PullResult> {
    const http = ctx.http ?? fetch;
    const token = checkToken(secrets);
    const account = accountPath(cfg);
    const out: PullResult = { records: { adCampaigns: [], adMetrics: [] }, cursor: { ...cursor }, calls: 0 };
    const warnings: string[] = [];

    const campaigns = await callJson(
      http,
      `${GRAPH}/${account}/campaigns?fields=id,name,objective,daily_budget,status,start_time&limit=200&access_token=${encodeURIComponent(token)}`,
    );
    out.calls += 1;
    const campMap = new Map<string, NormalizedCampaign>();
    for (const c of (campaigns.data as { data?: Array<Record<string, unknown>> }).data ?? []) {
      const camp: NormalizedCampaign = {
        remoteId: String(c.id),
        name: String(c.name ?? c.id),
        objective: typeof c.objective === 'string' ? c.objective : undefined,
        dailyBudget: c.daily_budget ? Number(c.daily_budget) / 100 : undefined, // Meta expose des centimes
        status: typeof c.status === 'string' ? c.status.toLowerCase() : undefined,
        startedOn: typeof c.start_time === 'string' ? c.start_time.slice(0, 10) : undefined,
      };
      campMap.set(camp.remoteId, camp);
      out.records.adCampaigns!.push(camp);
    }

    const since = sinceCursor(cursor, 'metrics', isoDaysAgo(30));
    const until = new Date().toISOString().slice(0, 10);
    let next: string | null =
      `${GRAPH}/${account}/insights?level=campaign&time_increment=1&fields=campaign_id,spend,impressions,clicks,actions,action_values,date_start&time_range=${encodeURIComponent(JSON.stringify({ since, until }))}&limit=200&access_token=${encodeURIComponent(token)}`;
    let pages = 0;
    let newest = since;
    while (next && pages < 10) {
      const { data } = await callJson(http, next);
      out.calls += 1;
      pages += 1;
      const body = data as { data?: Array<Record<string, unknown>>; paging?: { next?: string } };
      for (const row of body.data ?? []) {
        const campaignId = String(row.campaign_id ?? '');
        if (!campaignId) continue;
        if (!campMap.has(campaignId)) {
          // campagne absente de la liste (archivée) : on la crée en "paused"
          const extra: NormalizedCampaign = { remoteId: campaignId, name: `Meta ${campaignId}`, status: 'paused' };
          campMap.set(campaignId, extra);
          out.records.adCampaigns!.push(extra);
        }
        const metric = mapInsights(row, campaignId);
        if (metric.day) {
          out.records.adMetrics!.push(metric);
          if (metric.day > newest) newest = metric.day;
        }
      }
      next = body.paging?.next ?? null;
    }
    if (pages >= 10) warnings.push('10 pages d’insights atteintes : le reste sera récupéré au prochain passage');
    out.cursor.metrics = newest;
    out.warnings = warnings;
    return out;
  },

  async push(cfg, secrets, payload, ctx) {
    const http = ctx.http ?? fetch;
    const token = checkToken(secrets);
    if (String(payload.kind) === 'daily_budget') {
      const campaignId = String(payload.campaign_id ?? '');
      if (!campaignId) throw new ConnectorError('campaign_id requis', 400);
      const dailyBudget = Math.round(Number(payload.daily_budget ?? 0) * 100);
      if (!dailyBudget || dailyBudget < 100) throw new ConnectorError('daily_budget invalide (minimum 1,00)', 400);
      const { data } = await callJson(http, `${GRAPH}/${campaignId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ daily_budget: dailyBudget, access_token: token }),
      });
      return { ok: true, message: 'Budget quotidien mis à jour sur Meta', response: data };
    }
    if (String(payload.kind) === 'pause_campaign') {
      const campaignId = String(payload.campaign_id ?? '');
      const { data } = await callJson(http, `${GRAPH}/${campaignId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'PAUSED', access_token: token }),
      });
      return { ok: true, message: 'Campagne mise en pause sur Meta', response: data };
    }
    throw new ConnectorError(`action Meta inconnue : ${String(payload.kind)}`, 400);
  },
};
