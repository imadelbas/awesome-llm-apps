/**
 * Connecteur Shopify (Admin API REST, versionnée).
 *
 * Réel : URL construite depuis `shop_domain`, authentification par header
 * `X-Shopify-Access-Token`, pagination par `Link: rel="next"`, sync
 * incrémentale via `updated_at_min` (cursor). Un token invalide renvoie
 * exactement l'erreur Shopify (401/403), remontée telle quelle dans
 * `integration_logs` — aucune donnée n'est inventée en cas d'échec.
 *
 * Les champs `email`, `phone`, `address` des clients ne sont jamais stockés :
 * seuls `id`, `first_name/last_name`, `country` et la date de création le sont
 * (minimisation RGPD).
 */
import {
  Connector, ConnectorError, IntegrationConfig, PullResult, Secrets, TestResult,
  callJson, isoDaysAgo, sinceCursor,
} from './types';
import type { NormalizedOrder, NormalizedProduct, NormalizedCustomer } from './types';

const API_VERSION = '2025-10';

function baseUrl(cfg: IntegrationConfig): string {
  const domain = String(cfg.shop_domain ?? '').trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!/^[a-z0-9-]+\.myshopify\.com$/i.test(domain)) {
    throw new ConnectorError('shop_domain doit être de la forme ma-boutique.myshopify.com', 400);
  }
  return `https://${domain}/admin/api/${API_VERSION}`;
}

function headers(secrets: Secrets): Record<string, string> {
  if (!secrets.access_token) throw new ConnectorError('access_token Shopify manquant', 400);
  return { 'X-Shopify-Access-Token': secrets.access_token, 'Content-Type': 'application/json', Accept: 'application/json' };
}

/** Extrait l'URL suivante de la pagination Link (RFC 5988). */
export function nextLink(header: string | null): string | null {
  if (!header) return null;
  const part = header.split(',').find((p) => /rel="next"/.test(p));
  const match = part?.match(/<([^>]+)>/);
  return match ? match[1] : null;
}

interface ShopifyOrder {
  id: number | string;
  created_at: string;
  updated_at?: string;
  financial_status?: string;
  cancelled_at?: string | null;
  currency?: string;
  current_subtotal_price?: string;
  total_discounts?: string;
  total_shipping_price_set?: { shop_money?: { amount?: string } };
  total_tax?: string;
  total_price?: string;
  customer?: { id: number | string; first_name?: string; last_name?: string; email?: string };
  line_items?: Array<{
    id: number | string; sku?: string; title?: string; quantity: number; price?: string;
    total_discount_set?: { shop_money?: { amount?: string } };
  }>;
  refunds?: Array<{ transactions?: Array<{ amount?: string; kind?: string; status?: string }> }>;
}

const num = (v: unknown) => {
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Mapping Shopify → modèle AiPrice. Exporté et testé unitairement. */
export function mapOrder(o: ShopifyOrder, costBySku: Record<string, number> = {}): NormalizedOrder {
  const items = (o.line_items ?? []).map((li) => {
    const qty = li.quantity ?? 1;
    const unitPrice = num(li.price) - num(li.total_discount_set?.shop_money?.amount) / Math.max(1, qty);
    const sku = li.sku || String(li.id);
    return {
      remoteProductId: null,
      sku,
      name: li.title,
      qty,
      unitPrice: Math.round(unitPrice * 100) / 100,
      unitCost: costBySku[sku] ?? 0,
    };
  });
  const refunds = (o.refunds ?? []).flatMap((r) => r.transactions ?? [])
    .filter((t) => t.kind === 'refund' && (t.status === 'success' || t.status === undefined))
    .reduce((acc, t) => acc + num(t.amount), 0);
  const gross = num(o.current_subtotal_price) + num(o.total_discounts);
  const cogs = items.reduce((acc, it) => acc + (it.unitCost ?? 0) * it.qty, 0);
  return {
    remoteId: String(o.id),
    createdAt: o.created_at,
    status: o.cancelled_at ? 'cancelled' : (o.financial_status ?? 'unknown'),
    channel: 'Shopify',
    currency: o.currency ?? 'EUR',
    gross: Math.round(gross * 100) / 100,
    discount: Math.round(num(o.total_discounts) * 100) / 100,
    refunds: Math.round(refunds * 100) / 100,
    shipping: Math.round(num(o.total_shipping_price_set?.shop_money?.amount) * 100) / 100,
    tax: Math.round(num(o.total_tax) * 100) / 100,
    cogs: Math.round(cogs * 100) / 100,
    customer: o.customer ? {
      remoteId: String(o.customer.id),
      email: null, // minimisation : l'e-mail n'est pas répliqué
      name: [o.customer.first_name, o.customer.last_name].filter(Boolean).join(' ') || null,
      country: null,
    } : undefined,
    items,
  };
}

export function mapProduct(p: {
  id: number | string; title: string; status?: string;
  variants?: Array<{ id: number | string; sku?: string; price?: string; inventory_quantity?: number }>;
}): NormalizedProduct[] {
  const variants = p.variants?.length ? p.variants : [{ id: p.id, sku: undefined, price: '0', inventory_quantity: 0 }];
  return variants.map((v) => ({
    remoteId: String(v.id),
    sku: v.sku || String(v.id),
    name: p.title,
    price: num(v.price),
    stock: v.inventory_quantity ?? 0,
  }));
}

export const shopifyConnector: Connector = {
  kind: 'shopify',
  label: 'Shopify Admin',
  fields: [
    { name: 'shop_domain', label: 'Domaine myshopify', required: true, placeholder: 'ma-boutique.myshopify.com' },
    { name: 'access_token', label: 'Admin API access token', secret: true, required: true, placeholder: 'shpat_…', help: 'Scopes requis : read_orders, read_products, read_customers' },
    { name: 'webhook_secret', label: 'Secret webhook', secret: true, help: 'Utilisé pour vérifier X-Shopify-Hmac-Sha256' },
  ],

  async test(cfg, secrets, ctx): Promise<TestResult> {
    const http = ctx.http ?? fetch;
    try {
      const url = `${baseUrl(cfg)}/shop.json`;
      const { data, latencyMs } = await callJson(http, url, { headers: headers(secrets) });
      const shop = (data as { shop?: { name?: string; myshopify_domain?: string; currency?: string; plan_name?: string } }).shop;
      return {
        ok: true,
        message: `Boutique « ${shop?.name ?? 'inconnue'} » joignable (plan ${shop?.plan_name ?? 'n/a'})`,
        latencyMs,
        details: { domain: shop?.myshopify_domain, currency: shop?.currency },
      };
    } catch (err) {
      const e = err as ConnectorError;
      if (e.status === 400) return { ok: false, message: e.message, latencyMs: 0 };
      const hint = e.status === 401 || e.status === 403
        ? 'token expiré ou scopes insuffisants'
        : e.status === 404 ? 'domaine introuvable' : 'erreur réseau ou API';
      return { ok: false, message: `${e.message} (${hint})`, latencyMs: 0 };
    }
  },

  async pull(cfg, secrets, cursor, ctx): Promise<PullResult> {
    const http = ctx.http ?? fetch;
    const h = headers(secrets);
    const out: PullResult = { records: { orders: [], products: [], customers: [] }, cursor: { ...cursor }, calls: 0 };
    const warnings: string[] = [];

    // 1. Commandes modifiées depuis le curseur (max 5 pages par exécution).
    let url: string | null = `${baseUrl(cfg)}/orders.json?status=any&limit=250&updated_at_min=${encodeURIComponent(sinceCursor(cursor, 'orders', isoDaysAgo(30)))}`;
    let page = 0;
    let newest = String(cursor.orders ?? '');
    while (url && page < 5) {
      const { data, headers: resHeaders } = await callJson(http, url, { headers: h });
      out.calls += 1;
      page += 1;
      const orders = (data as { orders?: ShopifyOrder[] }).orders ?? [];
      for (const o of orders) {
        out.records.orders!.push(mapOrder(o));
        if (!newest || (o.updated_at ?? o.created_at) > newest) newest = o.updated_at ?? o.created_at;
      }
      url = nextLink(resHeaders.get('link'));
    }
    if (page >= 5) warnings.push('plafond de 5 pages atteint : la synchronisation reprendra au prochain passage');
    if (newest) out.cursor.orders = newest;

    // 2. Produits (stock & prix) — 2 pages maximum.
    let pUrl: string | null = `${baseUrl(cfg)}/products.json?limit=250`;
    let pPage = 0;
    while (pUrl && pPage < 2) {
      const { data, headers: resHeaders } = await callJson(http, pUrl, { headers: h });
      out.calls += 1;
      pPage += 1;
      for (const p of (data as { products?: Parameters<typeof mapProduct>[0][] }).products ?? []) {
        out.records.products!.push(...mapProduct(p));
      }
      pUrl = nextLink(resHeaders.get('link'));
    }

    out.cursor.products = new Date().toISOString();
    out.warnings = warnings;
    return out;
  },

  async push(cfg, secrets, payload, ctx) {
    const http = ctx.http ?? fetch;
    const kind = String(payload.kind ?? '');
    if (kind === 'price_update') {
      const variantId = String(payload.variant_id ?? '');
      if (!variantId) throw new ConnectorError('variant_id requis', 400);
      const { data } = await callJson(http, `${baseUrl(cfg)}/variants/${variantId}.json`, {
        method: 'PUT',
        headers: headers(secrets),
        body: JSON.stringify({ variant: { id: Number(variantId), price: String(payload.price) } }),
      });
      return { ok: true, message: 'Prix mis à jour sur Shopify', response: data };
    }
    if (kind === 'inventory_adjust') {
      throw new ConnectorError('inventory_adjust nécessite un location_id Shopify (non configuré)', 400);
    }
    throw new ConnectorError(`action Shopify inconnue : ${kind}`, 400);
  },
};
