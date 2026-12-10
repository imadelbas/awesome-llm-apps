/**
 * Tests de synchronisation sur une vraie base PostgreSQL (PGlite).
 *
 * Ce que l'on protège : la **idempotence** (rejouer une sync ne double pas le
 * CA), la séparation démo/connecteur, la remontée d'erreur sans donnée inventée,
 * et l'usage du curseur incrémental.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb, migrate } from '../lib/db';
import { persistRecords, runSync, saveIntegrationCredentials, publicIntegration, getIntegration } from '../lib/sync';
import { Fetcher } from '../lib/connectors/types';
import type { NormalizedOrder } from '../lib/connectors/types';

const ENV_STORE = 'st_sync_test';
let db: Awaited<ReturnType<typeof getDb>>;

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  // Ordre imposé par les contraintes de clés étrangères.
  await db.query(`DELETE FROM integrations WHERE id LIKE 'int_sync%'`);
  await db.query(`DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE store_id = $1)`, [ENV_STORE]);
  await db.query(`DELETE FROM orders WHERE store_id = $1`, [ENV_STORE]);
  await db.query(`DELETE FROM products WHERE store_id = $1`, [ENV_STORE]);
  await db.query(`DELETE FROM stores WHERE id = $1`, [ENV_STORE]);
  await db.query(`DELETE FROM brands WHERE id = 'br_sync'`);
  await db.query(`INSERT INTO brands (id, env, name) VALUES ('br_sync','prod','Sync Brand') ON CONFLICT DO NOTHING`);
  await db.query(
    `INSERT INTO stores (id, env, name, brand_id, platform, currency) VALUES ($1,'prod','Sync Shop','br_sync','shopify','EUR')
     ON CONFLICT DO NOTHING`, [ENV_STORE]);
});

function order(remoteId: string, gross = 100): NormalizedOrder {
  return {
    remoteId, createdAt: '2026-12-01T10:00:00Z', status: 'paid', channel: 'Shopify', currency: 'EUR',
    gross, discount: 0, refunds: 0, shipping: 0, tax: 20, cogs: 40,
    customer: { remoteId: `c${remoteId}`, name: 'Client Test', email: null, country: 'FR' },
    items: [{ sku: 'SYNC-1', qty: 1, unitPrice: gross, unitCost: 40 }],
  };
}

describe('persistRecords', () => {
  it('est idempotent : deux fois la même commande = une seule ligne et le même CA', async () => {
    await db.query(`DELETE FROM orders WHERE store_id = $1`, [ENV_STORE]);
    const first = await persistRecords('prod', ENV_STORE, 'shopify', { orders: [order('9001'), order('9002')] });
    expect(first.ordersInserted).toBe(2);
    const second = await persistRecords('prod', ENV_STORE, 'shopify', { orders: [order('9001'), order('9002')] });
    expect(second.ordersInserted).toBe(0);
    expect(second.ordersUpdated).toBe(2);
    const total = await db.one<{ n: number; sum: number }>(
      `SELECT count(*)::int AS n, COALESCE(SUM(gross),0) AS sum FROM orders WHERE store_id = $1`, [ENV_STORE]);
    expect(total?.n).toBe(2);
    expect(Number(total?.sum)).toBe(200);
  });

  it('met à jour une commande existante sans la dupliquer (montant changé)', async () => {
    await persistRecords('prod', ENV_STORE, 'shopify', { orders: [order('9003', 50)] });
    const updated = await persistRecords('prod', ENV_STORE, 'shopify', { orders: [order('9003', 70)] });
    expect(updated.ordersUpdated).toBe(1);
    const row = await db.one<{ gross: number }>(
      `SELECT gross FROM orders WHERE store_id = $1 AND remote_id = '9003'`, [ENV_STORE]);
    expect(Number(row?.gross)).toBe(70);
  });

  it('marque la provenance « connector » et ne modifie aucune ligne de démonstration', async () => {
    const demoBefore = await db.one<{ n: number; sum: number }>(
      `SELECT count(*)::int AS n, COALESCE(SUM(gross),0) AS sum FROM orders WHERE source = 'demo'`);
    await persistRecords('prod', ENV_STORE, 'shopify', { orders: [order('9004')] });
    const sources = await db.query<{ source: string; n: number }>(
      `SELECT source, count(*)::int AS n FROM orders WHERE store_id = $1 GROUP BY source ORDER BY source`, [ENV_STORE]);
    expect(sources.find((s) => s.source === 'connector')?.n).toBeGreaterThan(0);
    const demoAfter = await db.one<{ n: number; sum: number }>(
      `SELECT count(*)::int AS n, COALESCE(SUM(gross),0) AS sum FROM orders WHERE source = 'demo'`);
    expect(demoAfter?.n).toBe(demoBefore?.n);
    expect(Number(demoAfter?.sum)).toBe(Number(demoBefore?.sum));
  });

  it('un produit inconnu du catalogue n’empêche pas l’enregistrement de la commande', async () => {
    await persistRecords('prod', ENV_STORE, 'shopify', { orders: [order('9005')] });
    const item = await db.one<{ product_id: string | null; sku: string }>(
      `SELECT i.product_id, i.sku FROM order_items i JOIN orders o ON o.id = i.order_id
        WHERE o.store_id = $1 AND o.remote_id = '9005'`, [ENV_STORE]);
    expect(item?.sku).toBe('SYNC-1');
    expect(item?.product_id).toBeNull();
  });
});

describe('runSync', () => {
  function httpWith(routes: Array<{ match: RegExp; status?: number; body: unknown; headers?: Record<string, string> }>): Fetcher {
    return async (url) => {
      const route = routes.find((r) => r.match.test(url));
      if (!route) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify(route.body), { status: route.status ?? 200, headers: { 'content-type': 'application/json', ...(route.headers ?? {}) } });
    };
  }

  it('chiffre les credentials et ne les renvoie jamais en clair', async () => {
    const { id } = await saveIntegrationCredentials('us_admin', 'prod', {
      kind: 'shopify', name: 'Sync Shopify', storeId: ENV_STORE,
      config: { shop_domain: 'sync-shop.myshopify.com', access_token: 'shpat_supersecret', webhook_secret: '' },
      secrets: { access_token: 'shpat_supersecret' },
      id: 'int_sync_shopify',
    });
    const row = await getIntegration(id);
    expect(row?.credentials_enc).toBeTruthy();
    expect(row?.credentials_enc).not.toContain('shpat_supersecret');
    const pub = publicIntegration(row!);
    expect(JSON.stringify(pub)).not.toContain('supersecret');
    expect(pub.configured).toBe(true);
  });

  it('synchronise, avance le curseur et laisse le statut à « ok »', async () => {
    const http = httpWith([
      {
        match: /orders\.json/,
        body: { orders: [{ id: 777, created_at: '2026-12-05T09:00:00Z', updated_at: '2026-12-05T09:30:00Z', financial_status: 'paid', currency: 'EUR', current_subtotal_price: '89.00', total_discounts: '0', line_items: [{ id: 5, sku: 'OL-CHM-01', quantity: 1, price: '89.00' }] }] },
      },
      { match: /products\.json/, body: { products: [] } },
    ]);
    const res = await runSync('int_sync_shopify', { http });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.counts?.ordersInserted).toBe(1);
    const row = await getIntegration('int_sync_shopify');
    expect(row?.status).toBe('ok');
    expect((row?.cursor as Record<string, string>).orders).toBe('2026-12-05T09:30:00Z');
    expect(row?.last_sync_at).toBeTruthy();
  });

  it('une erreur d’authentification passe l’intégration en « error » et crée une alerte', async () => {
    const http = httpWith([{ match: /orders\.json/, status: 401, body: { errors: '[API] Invalid API key' } }]);
    const res = await runSync('int_sync_shopify', { http });
    expect(res.ok).toBe(false);
    const row = await getIntegration('int_sync_shopify');
    expect(row?.status).toBe('error');
    expect(row?.error_count).toBeGreaterThan(0);
    expect(row?.last_error).toContain('401');
    const alert = await db.one<{ n: number }>(
      `SELECT count(*)::int AS n FROM alerts WHERE title LIKE '%Sync Shopify%' AND severity = 'critical'`);
    expect(alert?.n).toBeGreaterThan(0);
  });

  it('journalise chaque tentative (succès et échec) dans integration_logs', async () => {
    const logs = await db.query<{ action: string; ok: boolean }>(
      `SELECT action, ok FROM integration_logs WHERE integration_id = 'int_sync_shopify' ORDER BY id DESC LIMIT 5`);
    expect(logs.some((l) => l.action === 'sync' && l.ok)).toBe(true);
    expect(logs.some((l) => l.action === 'sync' && !l.ok)).toBe(true);
  });

  it('refuse de synchroniser une intégration non configurée', async () => {
    await saveIntegrationCredentials('us_admin', 'prod', {
      kind: 'slack', name: 'Sync Slack', config: { channel: '#test' }, secrets: { bot_token: 'xoxb-1' }, id: 'int_sync_slack',
    });
    // Slack n'implémente pas pull : la sync doit échouer proprement, pas planter le serveur.
    const res = await runSync('int_sync_slack', { http: httpWith([]) });
    expect(res.ok).toBe(false);
  });
});
