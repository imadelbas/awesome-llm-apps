/**
 * Tests des connecteurs — transport HTTP injecté, aucune requête réseau.
 *
 * On vérifie ce qui casse en production : le contrat d'URL et d'en-têtes,
 * le mapping des réponses réelles (formats Shopify / Graph / TikTok / GAQL),
 * la pagination, le curseur incrémental, les erreurs d'auth et l'anti-SSRF.
 */
import { describe, expect, it } from 'vitest';
import { shopifyConnector, mapOrder, nextLink } from '../lib/connectors/shopify';
import { metaConnector, mapInsights } from '../lib/connectors/meta';
import { tiktokConnector, mapTikTokRow } from '../lib/connectors/tiktok';
import { googleAdsConnector, mapGoogleRow, resetTokenCache } from '../lib/connectors/google-ads';
import { slackConnector, assertPublicHttps } from '../lib/connectors/chat';
import { Fetcher } from '../lib/connectors/types';

interface Call { url: string; init?: RequestInit }

function mockFetch(routes: Array<{ match: RegExp; status?: number; body: unknown; headers?: Record<string, string> }>): { http: Fetcher; calls: Call[] } {
  const calls: Call[] = [];
  const http: Fetcher = async (url, init) => {
    calls.push({ url, init });
    const route = routes.find((r) => r.match.test(url));
    if (!route) return new Response(JSON.stringify({ error: 'not mocked', url }), { status: 404 });
    return new Response(typeof route.body === 'string' ? route.body : JSON.stringify(route.body), {
      status: route.status ?? 200,
      headers: { 'content-type': 'application/json', ...(route.headers ?? {}) },
    });
  };
  return { http, calls };
}

const ctx = (http: Fetcher) => ({ env: 'prod' as const, http });

describe('Shopify', () => {
  const cfg = { shop_domain: 'demo-shop.myshopify.com' };
  const secrets = { access_token: 'shpat_secret' };

  it('test() appelle shop.json avec le bon en-tête et la bonne version', async () => {
    const { http, calls } = mockFetch([{
      match: /\/admin\/api\/2025-10\/shop\.json$/,
      body: { shop: { name: 'Demo', myshopify_domain: 'demo-shop.myshopify.com', currency: 'EUR', plan_name: 'basic' } },
    }]);
    const res = await shopifyConnector.test(cfg, secrets, ctx(http));
    expect(res.ok).toBe(true);
    expect(res.message).toContain('Demo');
    expect(calls[0].url).toBe('https://demo-shop.myshopify.com/admin/api/2025-10/shop.json');
    expect((calls[0].init?.headers as Record<string, string>)['X-Shopify-Access-Token']).toBe('shpat_secret');
  });

  it('test() distingue un token expiré (401) et un domaine inconnu (404)', async () => {
    const unauthorized = await shopifyConnector.test(cfg, secrets, ctx(mockFetch([{
      match: /shop\.json/, status: 401, body: { errors: '[API] Invalid API key or access token' },
    }]).http));
    expect(unauthorized.ok).toBe(false);
    expect(unauthorized.message).toContain('token expiré ou scopes insuffisants');

    const notFound = await shopifyConnector.test(cfg, secrets, ctx(mockFetch([{ match: /shop\.json/, status: 404, body: {} }]).http));
    expect(notFound.message).toContain('domaine introuvable');
  });

  it('test() refuse un domaine non myshopify sans appel réseau', async () => {
    const { http, calls } = mockFetch([]);
    const res = await shopifyConnector.test({ shop_domain: 'evil.example.com' }, secrets, ctx(http));
    expect(res.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('mapOrder() convertit une commande réelle (remises, retours, TVA)', () => {
    const order = mapOrder({
      id: 4455667788,
      created_at: '2026-12-01T10:12:00Z',
      financial_status: 'paid',
      currency: 'EUR',
      current_subtotal_price: '180.00',
      total_discounts: '20.00',
      total_tax: '32.00',
      total_shipping_price_set: { shop_money: { amount: '4.90' } },
      customer: { id: 99, first_name: 'Léa', last_name: 'Moreau', email: 'lea@example.com' },
      line_items: [
        { id: 1, sku: 'OL-ROB-03', title: 'Robe midi', quantity: 1, price: '129.00', total_discount_set: { shop_money: { amount: '10.00' } } },
        { id: 2, sku: 'OL-TEE-05', title: 'T-shirt', quantity: 2, price: '35.50' },
      ],
      refunds: [{ transactions: [{ amount: '60.00', kind: 'refund', status: 'success' }] }],
    }, { 'OL-ROB-03': 58 });
    expect(order.remoteId).toBe('4455667788');
    expect(order.gross).toBe(200);            // subtotal + remises = prix avant remise
    expect(order.discount).toBe(20);
    expect(order.refunds).toBe(60);
    expect(order.tax).toBe(32);
    expect(order.items).toHaveLength(2);
    expect(order.items[0].unitPrice).toBe(119); // 129 - 10
    expect(order.items[0].unitCost).toBe(58);
    expect(order.items[1].unitPrice).toBe(35.5);
    expect(order.cogs).toBe(58);               // coût connu pour un seul SKU
    // minimisation RGPD : l'e-mail du client n'est pas répliqué
    expect((order.customer as unknown as { email: string | null }).email).toBeNull();
  });

  it('pull() suit la pagination et met à jour le curseur updated_at', async () => {
    const page2 = 'https://demo-shop.myshopify.com/admin/api/2025-10/orders.json?page_info=abc&limit=250';
    const { http, calls } = mockFetch([
      {
        match: /orders\.json\?status=any/,
        body: { orders: [{ id: 1, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', current_subtotal_price: '50', total_discounts: '0', line_items: [{ id: 9, sku: 'A', quantity: 1, price: '50' }] }] },
        headers: { link: `<${page2}>; rel="next"` },
      },
      { match: /page_info=abc/, body: { orders: [{ id: 2, created_at: '2026-11-03T10:00:00Z', updated_at: '2026-11-04T10:00:00Z', current_subtotal_price: '30', total_discounts: '0', line_items: [{ id: 8, sku: 'B', quantity: 1, price: '30' }] }] } },
      { match: /products\.json/, body: { products: [{ id: 77, title: 'Robe', variants: [{ id: 771, sku: 'OL-ROB-03', price: '129.00', inventory_quantity: 12 }] }] } },
    ]);
    const result = await shopifyConnector.pull(cfg, secrets, { orders: '2026-10-01T00:00:00Z' }, ctx(http));
    expect(result.records.orders).toHaveLength(2);
    expect(result.records.products).toHaveLength(1);
    expect(result.cursor.orders).toBe('2026-11-04T10:00:00Z');
    expect(calls[0].url).toContain('updated_at_min=2026-10-01T00%3A00%3A00Z');
    expect(result.calls).toBeGreaterThanOrEqual(3);
  });

  it('nextLink() ignore rel="previous" et gère les en-têtes absents', () => {
    expect(nextLink('<https://x/a>; rel="next", <https://x/b>; rel="previous"')).toBe('https://x/a');
    expect(nextLink('<https://x/b>; rel="previous"')).toBeNull();
    expect(nextLink(null)).toBeNull();
  });

  it('push() met à jour un prix de variante et refuse une action inconnue', async () => {
    const { http, calls } = mockFetch([{ match: /variants\/771\.json/, body: { variant: { id: 771, price: '137.00' } } }]);
    const ok = await shopifyConnector.push!(cfg, secrets, { kind: 'price_update', variant_id: '771', price: 137 }, ctx(http));
    expect(ok.ok).toBe(true);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ variant: { id: 771, price: '137' } });
    await expect(shopifyConnector.push!(cfg, secrets, { kind: 'nuke' }, ctx(http))).rejects.toThrow(/inconnue/);
  });
});

describe('Meta', () => {
  const cfg = { ad_account_id: '1234567890' };
  const secrets = { access_token: 'EAAG_token' };

  it('test() normalise act_<id> et signale un token invalide (code 190)', async () => {
    const okMock = mockFetch([{ match: /act_1234567890\?fields=name/, body: { name: 'Demo Ads', account_status: 1, currency: 'EUR' } }]);
    const ok = await metaConnector.test(cfg, secrets, ctx(okMock.http));
    expect(ok.ok).toBe(true);
    expect(okMock.calls[0].url).toContain('/act_1234567890?fields=');

    const bad = await metaConnector.test(cfg, secrets, ctx(mockFetch([{
      match: /graph\.facebook\.com/, status: 400,
      body: { error: { message: 'Invalid OAuth access token', code: 190 } },
    }]).http));
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('token invalide ou expiré');
  });

  it('test() remonte un compte non actif (account_status ≠ 1)', async () => {
    const res = await metaConnector.test(cfg, secrets, ctx(mockFetch([{
      match: /graph/, body: { name: 'Paused Ads', account_status: 2, currency: 'EUR' },
    }]).http));
    expect(res.ok).toBe(false);
    expect(res.message).toContain('account_status=2');
  });

  it('mapInsights() lit spend, actions purchases et action_values', () => {
    const metric = mapInsights({
      campaign_id: 'cmp_1',
      date_start: '2026-12-01',
      spend: '142.37',
      impressions: '52000',
      clicks: '1300',
      actions: [{ action_type: 'purchase', value: '18' }],
      action_values: [{ action_type: 'purchase', value: '1890.50' }],
      account_currency: 'EUR',
    }, 'cmp_1');
    expect(metric.spend).toBe(142.37);
    expect(metric.conversions).toBe(18);
    expect(metric.revenue).toBe(1890.5);
    expect(metric.day).toBe('2026-12-01');
  });

  it('pull() convertit les budgets en centimes et suit paging.next', async () => {
    const { http, calls } = mockFetch([
      {
        match: /\/campaigns\?/,
        body: { data: [{ id: 'c1', name: 'Prospection', objective: 'OUTCOME_SALES', daily_budget: '9000', status: 'ACTIVE', start_time: '2026-10-01T00:00:00+0000' }] },
      },
      {
        match: /insights\?level=campaign/, body: {
          data: [{ campaign_id: 'c1', spend: '90.00', impressions: '1000', clicks: '50', actions: [], action_values: [], date_start: '2026-12-01' }],
          paging: { next: 'https://graph.facebook.com/v23.0/act_1/insights?page=2' },
        },
      },
      { match: /insights\?page=2/, body: { data: [{ campaign_id: 'archived', spend: '10', impressions: '10', clicks: '1', date_start: '2026-12-02' }] } },
    ]);
    const result = await metaConnector.pull(cfg, secrets, {}, ctx(http));
    expect(result.records.adCampaigns).toHaveLength(2); // la campagne archivée est créée en pause
    expect(result.records.adCampaigns![0].dailyBudget).toBe(90);
    expect(result.records.adMetrics).toHaveLength(2);
    expect(result.cursor.metrics).toBe('2026-12-02');
    expect(calls).toHaveLength(3);
  });

  it('pull() respecte le curseur (since = date du curseur)', async () => {
    const { http, calls } = mockFetch([
      { match: /\/campaigns\?/, body: { data: [] } },
      { match: /insights/, body: { data: [] } },
    ]);
    await metaConnector.pull(cfg, secrets, { metrics: '2026-11-20' }, ctx(http));
    expect(decodeURIComponent(calls[1].url)).toContain('"since":"2026-11-20"');
  });

  it('push() refuse un budget inférieur à 1,00 €', async () => {
    const { http } = mockFetch([]);
    await expect(metaConnector.push!(cfg, secrets, { kind: 'daily_budget', campaign_id: 'c1', daily_budget: 0.5 }, ctx(http)))
      .rejects.toThrow(/daily_budget invalide/);
  });
});

describe('TikTok', () => {
  const cfg = { advertiser_id: '7123456789012345678' };
  const secrets = { access_token: 'tt_token' };

  it('test() lit l’enveloppe {code, message, data}', async () => {
    const res = await tiktokConnector.test(cfg, secrets, ctx(mockFetch([{
      match: /advertiser\/info/, body: { code: 0, message: 'OK', data: [{ name: 'Demo TikTok', currency: 'EUR', status: 'STATUS_ENABLE' }] },
    }]).http));
    expect(res.ok).toBe(true);
    expect(res.message).toContain('Demo TikTok');
  });

  it('test() traduit un code d’auth TikTok en échec explicite', async () => {
    const res = await tiktokConnector.test(cfg, secrets, ctx(mockFetch([{
      match: /advertiser\/info/, body: { code: 40105, message: 'The access token is invalid.' },
    }]).http));
    expect(res.ok).toBe(false);
    expect(res.message).toContain('40105');
  });

  it('mapTikTokRow() gère la faute de frappe « convertions » de l’API', () => {
    const metric = mapTikTokRow({
      dimensions: { campaign_id: '1789', stat_time_day: '2026-12-01 00:00:00' },
      metrics: { spend: '88.10', impressions: '40000', clicks: '900', convertions: '12', total_purchase_value: '940.25' },
    });
    expect(metric?.conversions).toBe(12);
    expect(metric?.revenue).toBe(940.25);
    expect(metric?.day).toBe('2026-12-01');
  });

  it('pull() demande les dimensions et métriques au bon format', async () => {
    const { http, calls } = mockFetch([
      { match: /campaign\/get/, body: { code: 0, message: 'OK', data: { list: [{ campaign_id: '1789', campaign_name: 'UGC Robe', budget: 90, operation_status: 'ENABLE' }] } } },
      { match: /report\/integrated\/get/, body: { code: 0, message: 'OK', data: { list: [{ dimensions: { campaign_id: '1789', stat_time_day: '2026-12-02 00:00:00' }, metrics: { spend: '10', impressions: '100', clicks: '5', convertions: '1', total_purchase_value: '79' } }] } } },
    ]);
    const result = await tiktokConnector.pull(cfg, secrets, {}, ctx(http));
    expect(result.records.adCampaigns).toHaveLength(1);
    expect(result.records.adMetrics).toHaveLength(1);
    const reportUrl = decodeURIComponent(calls[1].url);
    expect(reportUrl).toContain('["campaign_id","stat_time_day"]');
    expect(reportUrl).toContain('data_level=AUCTION_CAMPAIGN');
  });
});

describe('Google Ads', () => {
  const cfg = { customer_id: '123-456-7890', login_customer_id: '987-654-3210' };
  const secrets = {
    client_id: 'cid', client_secret: 'csecret', refresh_token: 'refresh-123',
    developer_token: 'dev-token',
  };

  it('test() échange le refresh token puis interroge GAQL avec les en-têtes requis', async () => {
    resetTokenCache();
    const { http, calls } = mockFetch([
      { match: /oauth2\.googleapis\.com\/token/, body: { access_token: 'ya29.token', expires_in: 3600 } },
      { match: /googleAds:searchStream/, body: [{ results: [{ customer: { descriptiveName: 'Demo Google', currencyCode: 'EUR' } }] }] },
    ]);
    const res = await googleAdsConnector.test(cfg, secrets, ctx(http));
    expect(res.ok).toBe(true);
    expect(res.message).toContain('Demo Google');
    const searchCall = calls[1];
    expect(searchCall.url).toBe('https://googleads.googleapis.com/v20/customers/1234567890/googleAds:searchStream');
    const headers = searchCall.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer ya29.token');
    expect(headers['developer-token']).toBe('dev-token');
    expect(headers['login-customer-id']).toBe('9876543210');
    const body = JSON.parse(String(searchCall.init?.body));
    expect(body.query).toContain('FROM customer');
  });

  it('test() signale un refresh token révoqué (invalid_grant)', async () => {
    resetTokenCache();
    const res = await googleAdsConnector.test(cfg, secrets, ctx(mockFetch([{
      match: /oauth2\.googleapis\.com\/token/, status: 400,
      body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' },
    }]).http));
    expect(res.ok).toBe(false);
    expect(res.message).toContain('refresh token révoqué ou client OAuth invalide');
    expect(res.message).toContain('invalid_grant');
  });

  it('mapGoogleRow() convertit les micros et les décimales GAQL', () => {
    const metric = mapGoogleRow({
      campaign: { id: '111' },
      segments: { date: '2026-12-03' },
      metrics: { impressions: '12000', clicks: '340', costMicros: '25600000', conversions: '7.5', conversionsValue: '980.4' },
      customer: { currencyCode: 'EUR' },
    });
    expect(metric?.spend).toBe(25.6);
    expect(metric?.conversions).toBe(8);
    expect(metric?.revenue).toBe(980.4);
  });

  it('pull() borne la requête de métriques à la fenêtre du curseur', async () => {
    resetTokenCache();
    const { http, calls } = mockFetch([
      { match: /oauth2\.googleapis\.com\/token/, body: { access_token: 'ya29.pull', expires_in: 3600 } },
      { match: /googleAds:searchStream/, body: [{ results: [] }] },
    ]);
    await googleAdsConnector.pull(cfg, secrets, { metrics: '2026-11-15' }, ctx(http));
    const queries = calls
      .filter((c) => /googleAds:searchStream/.test(c.url))
      .map((c) => JSON.parse(String(c.init?.body)).query as string);
    expect(queries[1]).toContain("BETWEEN '2026-11-15'");
  });
});

describe('Slack & sécurité réseau', () => {
  it('test() remonte l’erreur Slack telle quelle', async () => {
    const res = await slackConnector.test({ channel: '#ops' }, { bot_token: 'xoxb-1' }, ctx(mockFetch([{
      match: /slack\.com\/api\/auth\.test/, body: { ok: false, error: 'invalid_auth' },
    }]).http));
    expect(res.ok).toBe(false);
    expect(res.message).toContain('invalid_auth');
  });

  it('assertPublicHttps() bloque localhost, IP privées et HTTP', () => {
    expect(() => assertPublicHttps('http://example.com/hook')).toThrow(/HTTPS/);
    expect(() => assertPublicHttps('https://localhost/hook')).toThrow(/SSRF/);
    expect(() => assertPublicHttps('https://127.0.0.1/hook')).toThrow(/SSRF/);
    expect(() => assertPublicHttps('https://169.254.169.254/latest/meta-data')).toThrow(/SSRF/);
    expect(() => assertPublicHttps('https://10.0.0.5/hook')).toThrow(/SSRF/);
    expect(assertPublicHttps('https://hooks.example.com/aiprice').hostname).toBe('hooks.example.com');
  });
});
