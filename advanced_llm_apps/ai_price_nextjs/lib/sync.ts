/**
 * Orchestrateur de synchronisation des connecteurs.
 *
 * Responsabilités :
 *  1. déchiffrer les credentials (AES-256-GCM) juste avant l'appel ;
 *  2. exécuter `pull` du connecteur avec un `fetch` réel ;
 *  3. **upsert idempotent** des enregistrements normalisés (rejouer une sync ne
 *     crée pas de doublons, ne double pas le CA) ;
 *  4. journaliser le résultat dans `integration_logs` et exposer l'état dans
 *     `integrations` (ok / degraded / error, latence, compteur d'erreurs) ;
 *  5. ne jamais inventer de données : en cas d'échec, le statut passe en erreur
 *     et l'interface affiche « indisponible ».
 */
import { getDb } from './db';
import { open, seal } from './crypto';
import { audit } from './audit';
import { getConnector } from './connectors/registry';
import type { Fetcher, IntegrationConfig, NormalizedAdMetric, NormalizedOrder, NormalizedProduct } from './connectors/types';

export interface IntegrationRow {
  id: string;
  env: string;
  kind: string;
  name: string;
  store_id: string | null;
  status: string;
  credentials_enc: string | null;
  config: Record<string, unknown>;
  cursor: Record<string, unknown>;
  last_sync_at: string | null;
  last_error: string | null;
  error_count: number;
  token_expires_at: string | null;
  sync_enabled: boolean;
}

export interface UpsertCounts {
  ordersInserted: number;
  ordersUpdated: number;
  productsUpserted: number;
  campaignsUpserted: number;
  adMetricsUpserted: number;
  customersUpserted: number;
}

const emptyCounts = (): UpsertCounts => ({
  ordersInserted: 0, ordersUpdated: 0, productsUpserted: 0,
  campaignsUpserted: 0, adMetricsUpserted: 0, customersUpserted: 0,
});

export async function getIntegration(id: string): Promise<IntegrationRow | null> {
  const db = await getDb();
  return db.one<IntegrationRow>(`SELECT * FROM integrations WHERE id = $1`, [id]);
}

export async function saveIntegrationCredentials(
  actor: string,
  env: string,
  input: { kind: string; name: string; storeId?: string | null; config: Record<string, unknown>; secrets: Record<string, string>; id?: string },
): Promise<{ id: string }> {
  const db = await getDb();
  const connector = getConnector(input.kind);
  const required = connector.fields.filter((f) => f.secret && f.required).map((f) => f.name);
  const missing = required.filter((name) => !input.secrets[name]);
  if (missing.length) throw Object.assign(new Error(`secrets manquants : ${missing.join(', ')}`), { status: 400 });

  const id = input.id ?? `int_${input.kind}_${Math.random().toString(36).slice(2, 10)}`;
  const enc = seal(JSON.stringify(input.secrets));
  // Un secret ne doit jamais être recopié dans `config` (qui, lui, est renvoyé au client).
  const publicConfig = publicConfigOnly(connector.fields, input.config);
  const existing = await db.one(`SELECT id FROM integrations WHERE id = $1`, [id]);
  if (existing) {
    await db.query(
      `UPDATE integrations SET name = $2, store_id = $3, config = $4::jsonb, credentials_enc = $5,
              status = 'not_configured', last_error = NULL, error_count = 0 WHERE id = $1`,
      [id, input.name, input.storeId ?? null, JSON.stringify(publicConfig), enc],
    );
  } else {
    await db.query(
      `INSERT INTO integrations (id, env, kind, name, store_id, status, credentials_enc, config)
       VALUES ($1,$2,$3,$4,$5,'not_configured',$6,$7::jsonb)`,
      [id, env, input.kind, input.name, input.storeId ?? null, enc, JSON.stringify(publicConfig)],
    );
  }
  await audit(env, actor, 'integration.save', id, input.kind);
  return { id };
}

/** Ne conserve dans `config` que les champs déclarés non secrets par le connecteur. */
export function publicConfigOnly(fields: Array<{ name: string; secret?: boolean }>, config: Record<string, unknown>): Record<string, unknown> {
  const allowed = new Set(fields.filter((f) => !f.secret).map((f) => f.name));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) if (allowed.has(k)) out[k] = v;
  return out;
}

/** Ne renvoie jamais les secrets : uniquement des indices et des champs publics. */
export function publicIntegration(row: IntegrationRow) {
  const { credentials_enc, ...rest } = row;
  const configured = Boolean(credentials_enc);
  return {
    ...rest,
    configured,
    secret_hint: configured ? '•••• (chiffré AES-256-GCM)' : null,
  };
}

async function log(
  integrationId: string, level: 'info' | 'warn' | 'error', action: string, ok: boolean,
  latencyMs: number | null, records: number | null, message: string | null,
): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO integration_logs (integration_id, level, action, ok, latency_ms, records, message)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [integrationId, level, action, ok, latencyMs, records, message],
  );
}

async function setStatus(id: string, status: string, error: string | null, latency?: number): Promise<void> {
  const db = await getDb();
  await db.query(
    `UPDATE integrations
        SET status = $2,
            last_error = $3,
            error_count = CASE WHEN $2 = 'error' THEN error_count + 1 ELSE 0 END,
            last_sync_at = CASE WHEN $2 = 'ok' THEN now() ELSE last_sync_at END
      WHERE id = $1`, [id, status, error]);
  void latency;
}

export async function testIntegration(id: string, http?: Fetcher) {
  const row = await getIntegration(id);
  if (!row) throw Object.assign(new Error('intégration introuvable'), { status: 404 });
  if (!row.credentials_enc) throw Object.assign(new Error('credentials non configurés'), { status: 400 });
  const connector = getConnector(row.kind);
  let secrets: Record<string, string>;
  try {
    secrets = open(row.credentials_enc);
  } catch {
    throw Object.assign(new Error('credentials illisibles (clé de chiffrement changée ?)'), { status: 500 });
  }
  const started = Date.now();
  const result = await connector.test(row.config as IntegrationConfig, secrets, { env: row.env as 'prod' | 'sim', storeId: row.store_id ?? undefined, http });
  const latency = result.latencyMs || Date.now() - started;
  await setStatus(id, result.ok ? 'ok' : 'error', result.ok ? null : result.message, latency);
  await log(id, result.ok ? 'info' : 'error', 'test', result.ok, latency, null, result.message);
  await audit(row.env, 'system', 'integration.test', id, result.message);
  return { ...result, latencyMs: latency };
}

/** Upsert idempotent des enregistrements normalisés. Exporté pour les tests. */
export async function persistRecords(
  env: string, storeId: string | null, kind: string, records: {
    orders?: NormalizedOrder[]; products?: NormalizedProduct[]; adMetrics?: NormalizedAdMetric[];
    adCampaigns?: Array<{ remoteId: string; name: string; objective?: string; dailyBudget?: number; status?: string; startedOn?: string }>;
    customers?: Array<{ remoteId: string; email?: string | null; name?: string | null; country?: string | null; createdAt?: string }>;
  },
  adAccountId?: string | null,
): Promise<UpsertCounts> {
  const db = await getDb();
  const counts = emptyCounts();

  for (const product of records.products ?? []) {
    if (!storeId) break;
    const existing = await db.one<{ id: string }>(
      `SELECT id FROM products WHERE env = $1 AND store_id = $2 AND sku = $3`, [env, storeId, product.sku]);
    if (existing) {
      await db.query(
        `UPDATE products SET remote_id = $2, name = $3, price = $4, stock = $5, source = 'connector', updated_at = now()
          WHERE id = $1`,
        [existing.id, product.remoteId, product.name, product.price, product.stock]);
    } else {
      await db.query(
        `INSERT INTO products (id, env, store_id, remote_id, sku, name, cost, price, stock, reorder_at, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'connector')`,
        [`pd_${product.remoteId}`, env, storeId, product.remoteId, product.sku, product.name,
          product.cost ?? 0, product.price, product.stock, Math.max(5, Math.round(product.stock * 0.2))]);
    }
    counts.productsUpserted += 1;
  }

  for (const order of records.orders ?? []) {
    if (!storeId) break;
    let customerId: string | null = null;
    if (order.customer?.remoteId) {
      const cid = `cu_${order.customer.remoteId}`;
      await db.query(
        `INSERT INTO customers (id, env, remote_id, name, email, country, source)
         VALUES ($1,$2,$3,$4,$5,$6,'connector')
         ON CONFLICT (env, remote_id) DO UPDATE SET name = COALESCE(EXCLUDED.name, customers.name)`,
        [cid, env, order.customer.remoteId, order.customer.name ?? 'Client Shopify',
          order.customer.email ?? null, order.customer.country ?? null]);
      customerId = cid;
      counts.customersUpserted += 1;
    }
    const existing = await db.one<{ id: string }>(
      `SELECT id FROM orders WHERE env = $1 AND store_id = $2 AND remote_id = $3`, [env, storeId, order.remoteId]);
    const id = existing?.id ?? `or_${kind}_${order.remoteId}`;
    if (existing) {
      await db.query(
        `UPDATE orders SET created_at = $2, status = $3, channel = $4, currency = $5, gross = $6, discount = $7,
                refunds = $8, shipping = $9, tax = $10, cogs = $11, source = 'connector', synced_at = now()
          WHERE id = $1`,
        [id, order.createdAt, order.status, order.channel, order.currency, order.gross, order.discount,
          order.refunds, order.shipping, order.tax, order.cogs]);
      counts.ordersUpdated += 1;
    } else {
      await db.query(
        `INSERT INTO orders (id, env, store_id, customer_id, remote_id, created_at, status, channel, currency,
                             gross, discount, refunds, shipping, tax, cogs, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'connector')`,
        [id, env, storeId, customerId, order.remoteId, order.createdAt, order.status, order.channel,
          order.currency, order.gross, order.discount, order.refunds, order.shipping, order.tax, order.cogs]);
      counts.ordersInserted += 1;
    }
    await db.query(`DELETE FROM order_items WHERE order_id = $1`, [id]);
    for (const item of order.items) {
      const product = storeId
        ? await db.one<{ id: string }>(`SELECT id FROM products WHERE env = $1 AND store_id = $2 AND sku = $3`, [env, storeId, item.sku])
        : null;
      await db.query(
        `INSERT INTO order_items (order_id, product_id, sku, qty, unit_price, unit_cost) VALUES ($1,$2,$3,$4,$5,$6)`,
        [id, product?.id ?? null, item.sku, item.qty, item.unitPrice, item.unitCost ?? 0]);
    }
  }

  if (records.adCampaigns?.length || records.adMetrics?.length) {
    let accountId = adAccountId ?? null;
    if (!accountId) {
      const existingAccount = await db.one<{ id: string }>(
        `SELECT id FROM ad_accounts WHERE env = $1 AND platform = $2 LIMIT 1`, [env, kind]);
      if (existingAccount) accountId = existingAccount.id;
      else {
        accountId = `adacc_${kind}_${env}`;
        await db.query(
          `INSERT INTO ad_accounts (id, env, store_id, platform, remote_id, name) VALUES ($1,$2,$3,$4,$5,$6)`,
          [accountId, env, storeId, kind, `${kind}-default`, `${kind} (connecteur)`]);
      }
    }
    for (const campaign of records.adCampaigns ?? []) {
      await db.query(
        `INSERT INTO ad_campaigns (id, env, ad_account_id, remote_id, name, objective, daily_budget, status, started_on)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (ad_account_id, remote_id) DO UPDATE
           SET name = EXCLUDED.name,
               daily_budget = COALESCE(EXCLUDED.daily_budget, ad_campaigns.daily_budget),
               status = COALESCE(EXCLUDED.status, ad_campaigns.status)`,
        [`cmp_${kind}_${campaign.remoteId}`, env, accountId, campaign.remoteId, campaign.name,
          campaign.objective ?? null, campaign.dailyBudget ?? 0, campaign.status ?? 'active',
          campaign.startedOn ?? null]);
      counts.campaignsUpserted += 1;
    }
    for (const metric of records.adMetrics ?? []) {
      const campaignRow = await db.one<{ id: string }>(
        `SELECT id FROM ad_campaigns WHERE ad_account_id = $1 AND remote_id = $2`, [accountId, metric.campaignRemoteId]);
      if (!campaignRow) continue;
      await db.query(
        `INSERT INTO ad_metrics (env, campaign_id, day, impressions, clicks, conversions, spend, revenue, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'connector')
         ON CONFLICT (campaign_id, day, source) DO UPDATE
           SET impressions = EXCLUDED.impressions, clicks = EXCLUDED.clicks,
               conversions = EXCLUDED.conversions, spend = EXCLUDED.spend, revenue = EXCLUDED.revenue`,
        [env, campaignRow.id, metric.day, metric.impressions, metric.clicks, metric.conversions,
          metric.spend, metric.revenue]);
      counts.adMetricsUpserted += 1;
    }
  }
  return counts;
}

export async function runSync(id: string, options: { http?: Fetcher; actor?: string } = {}) {
  const row = await getIntegration(id);
  if (!row) throw Object.assign(new Error('intégration introuvable'), { status: 404 });
  if (!row.sync_enabled) throw Object.assign(new Error('synchronisation désactivée pour cette intégration'), { status: 409 });
  if (!row.credentials_enc) throw Object.assign(new Error('credentials non configurés'), { status: 400 });
  const connector = getConnector(row.kind);
  const secrets = open(row.credentials_enc);
  const started = Date.now();
  try {
    const result = await connector.pull(row.config as IntegrationConfig, secrets, row.cursor ?? {}, {
      env: row.env as 'prod' | 'sim', storeId: row.store_id ?? undefined, http: options.http ?? fetch,
    });
    const counts = await persistRecords(row.env, row.store_id, row.kind, result.records);
    const db = await getDb();
    await db.query(`UPDATE integrations SET cursor = $2::jsonb WHERE id = $1`, [id, JSON.stringify(result.cursor)]);
    const records = Object.values(counts).reduce((a, b) => a + b, 0);
    await setStatus(id, result.warnings?.length ? 'degraded' : 'ok', result.warnings?.join(' ; ') ?? null);
    await log(id, result.warnings?.length ? 'warn' : 'info', 'sync', true, Date.now() - started, records,
      `${result.calls} appel(s) API — ${JSON.stringify(counts)}`);
    await audit(row.env, options.actor ?? 'system', 'integration.sync', id, `${records} enregistrements`);
    return { ok: true, counts, calls: result.calls, warnings: result.warnings ?? [], latencyMs: Date.now() - started };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await setStatus(id, 'error', message);
    await log(id, 'error', 'sync', false, Date.now() - started, null, message);
    await audit(row.env, options.actor ?? 'system', 'integration.sync.failed', id, message);
    const db = await getDb();
    await db.query(
      `INSERT INTO alerts (id, env, kind, severity, title, body, link)
       VALUES ($1,$2,'integration','critical',$3,$4,'/integrations')`,
      [`al_sync_${Date.now()}`, row.env, `Synchronisation ${row.name} en échec`, message.slice(0, 400)]);
    return { ok: false, error: message, latencyMs: Date.now() - started };
  }
}

export async function syncAll(env: string, options: { http?: Fetcher } = {}) {
  const db = await getDb();
  const rows = await db.query<{ id: string }>(
    `SELECT id FROM integrations WHERE env = $1 AND sync_enabled = true AND kind = ANY($2::text[])`,
    [env, ['shopify', 'meta', 'tiktok', 'google']]);
  const results = [];
  for (const row of rows) results.push({ id: row.id, ...(await runSync(row.id, options)) });
  return results;
}
