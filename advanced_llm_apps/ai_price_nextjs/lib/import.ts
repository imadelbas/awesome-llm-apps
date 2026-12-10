/**
 * Import de données réelles au format CSV (export Shopify / WooCommerce / Excel).
 *
 * Règles non négociables :
 *  - l'analyse est faite **avant** toute écriture : un fichier dont l'en-tête ne
 *    correspond pas est rejeté avec la liste des colonnes attendues ;
 *  - les lignes invalides sont comptées et expliquées, jamais devinées ;
 *  - chaque commande importée est marquée `source = 'connector'` (données réelles)
 *    et n'écrase **jamais** une ligne de démonstration ;
 *  - tout est journalisé dans `imports` (fichier, volumes, anomalies, auteur).
 */
import { getDb } from './db';
import { audit } from './audit';
import type { Env } from './env';
import { persistRecords } from './sync';
import { newId } from './http';

export interface ColumnSpec {
  /** Nom canonique utilisé en interne. */
  key: string;
  label: string;
  aliases: string[];
  required?: boolean;
  type: 'text' | 'date' | 'int' | 'money';
  help?: string;
}

export const ORDER_COLUMNS: ColumnSpec[] = [
  { key: 'orderId', label: 'Numéro de commande', aliases: ['orderid', 'order_id', 'name', 'commande', 'numero', 'commandeid', 'id', 'ordernumber', 'numerodecommande', 'ncommande', 'ref'], required: true, type: 'text', help: 'identifiant unique de la commande' },
  { key: 'date', label: 'Date', aliases: ['date', 'createdat', 'created_at', 'datecommande', 'orderdate', 'date_commande'], required: true, type: 'date', help: 'AAAA-MM-JJ ou JJ/MM/AAAA' },
  { key: 'total', label: 'Total encaissé', aliases: ['total', 'gross', 'montant', 'totalttc', 'totalprix', 'amount', 'totalencaisse', 'prixtotal'], required: true, type: 'money', help: 'montant payé par le client, TTC' },
  { key: 'sku', label: 'SKU', aliases: ['sku', 'lineitemsku', 'line_item_sku', 'article', 'reference'], type: 'text' },
  { key: 'qty', label: 'Quantité', aliases: ['qty', 'quantity', 'quantite', 'lineitemquantity'], type: 'int' },
  { key: 'unitCost', label: 'Coût unitaire', aliases: ['cost', 'unitcost', 'cout', 'coutunitaire', 'unit_cost', 'prixachat'], type: 'money', help: 'sans lui, la marge ne peut pas être calculée' },
  { key: 'unitPrice', label: 'Prix unitaire', aliases: ['price', 'unitprice', 'prix', 'prixunitaire', 'unit_price'], type: 'money' },
  { key: 'discount', label: 'Remise', aliases: ['discount', 'remise', 'discounts', 'totaldiscount'], type: 'money' },
  { key: 'refunds', label: 'Remboursements', aliases: ['refund', 'refunds', 'remboursement', 'totalrefunded'], type: 'money' },
  { key: 'shipping', label: 'Livraison', aliases: ['shipping', 'livraison', 'fraisport', 'shippingprice'], type: 'money' },
  { key: 'tax', label: 'Taxes', aliases: ['tax', 'taxes', 'tva', 'totaltax'], type: 'money' },
  { key: 'channel', label: 'Canal', aliases: ['channel', 'canal', 'source', 'origemedia'], type: 'text' },
  { key: 'status', label: 'Statut', aliases: ['status', 'statut', 'financialstatus', 'etat'], type: 'text' },
  { key: 'customerEmail', label: 'E-mail client', aliases: ['email', 'customeremail', 'customer_email', 'clientemail', 'emailclient', 'mail'], type: 'text' },
  { key: 'customerName', label: 'Nom client', aliases: ['customer', 'customername', 'client', 'nom'], type: 'text' },
  { key: 'country', label: 'Pays', aliases: ['country', 'pays', 'shippingcountry'], type: 'text' },
];

export const PRODUCT_COLUMNS: ColumnSpec[] = [
  { key: 'sku', label: 'SKU', aliases: ['sku', 'reference', 'code'], required: true, type: 'text' },
  { key: 'name', label: 'Nom du produit', aliases: ['name', 'nom', 'product', 'produit', 'title'], required: true, type: 'text' },
  { key: 'price', label: 'Prix de vente', aliases: ['price', 'prix', 'prixvente', 'unitprice'], required: true, type: 'money' },
  { key: 'cost', label: 'Coût d’achat', aliases: ['cost', 'cout', 'prixachat', 'unitcost', 'cogs'], type: 'money' },
  { key: 'stock', label: 'Stock', aliases: ['stock', 'quantity', 'quantite', 'inventory', 'qty'], type: 'int' },
  { key: 'reorderAt', label: 'Seuil de réappro', aliases: ['reorder', 'seuil', 'reorderat', 'seuilreappro', 'minstock'], type: 'int' },
];

const norm = (s: string) =>
  s.replace(/^\ufeff/, '').trim().toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

/** Détecte le séparateur le plus probable (, ; ou tabulation). */
export function detectDelimiter(firstLine: string): string {
  const counts: Array<[string, number]> = [[';', (firstLine.match(/;/g) ?? []).length], [',', (firstLine.match(/,/g) ?? []).length], ['\t', (firstLine.match(/\t/g) ?? []).length]];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

/** Analyse CSV (guillemets, séparateurs, retours à la ligne dans les cellules). */
export function parseCsv(text: string): { header: string[]; rows: string[][]; delimiter: string } {
  const input = text.replace(/^\ufeff/, '');
  const firstLine = input.slice(0, input.indexOf('\n') === -1 ? input.length : input.indexOf('\n'));
  const delimiter = detectDelimiter(firstLine);
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (field.length > 0 || row.length > 0) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  const cleaned = rows.filter((r) => r.some((c) => c.trim() !== ''));
  const header = (cleaned.shift() ?? []).map((h) => h.trim());
  return { header, rows: cleaned, delimiter };
}

/** Associe chaque colonne du fichier à une colonne connue. */
export function mapColumns(header: string[], specs: ColumnSpec[]): { mapping: Record<string, number>; missing: string[]; unknown: string[] } {
  const mapping: Record<string, number> = {};
  // 1) correspondance exacte, 2) inclusion (« total encaissé » ⊃ « total »).
  const aliases = specs.flatMap((spec) => spec.aliases.map((alias) => ({ spec, alias: norm(alias) })))
    .sort((a, b) => b.alias.length - a.alias.length);
  header.forEach((h, index) => {
    const key = norm(h);
    const exact = aliases.find((a) => a.alias === key);
    const partial = exact ?? (key.length >= 4 ? aliases.find((a) => a.alias.length >= 4 && key.includes(a.alias)) : undefined);
    if (partial && mapping[partial.spec.key] === undefined) mapping[partial.spec.key] = index;
  });
  const missing = specs.filter((s) => s.required && mapping[s.key] === undefined).map((s) => s.label);
  const mapped = new Set(Object.values(mapping));
  const unknown = header.filter((_, index) => !mapped.has(index));
  return { mapping, missing, unknown };
}

export function parseMoney(v: string | undefined): number | null {
  if (v === undefined || v === null) return null;
  let s = String(v).trim().replace(/[€$£\s\u00a0\u202f]/g, '');
  if (s === '') return null;
  // Formats : 1 234,56 (fr) / 1,234.56 (en) / (12,50) négatif
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

export function parseDate(v: string | undefined): string | null {
  if (!v) return null;
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  // Validation réelle : 2026-13-45 doit être rejeté (le parseur JS, lui, roulerait en 2027).
  if (m) {
    const [, y, mo, d] = m;
    const dt = new Date(`${y}-${mo}-${d}T00:00:00Z`);
    const valid = dt.getUTCFullYear() === Number(y) && dt.getUTCMonth() + 1 === Number(mo) && dt.getUTCDate() === Number(d);
    return valid ? `${y}-${mo}-${d}` : null;
  }
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return null;
}

const STATUS_MAP: Record<string, string> = {
  payee: 'paid', paid: 'paid', paye: 'paid', regle: 'paid', complete: 'paid', completed: 'paid',
  remboursee: 'refunded', refunded: 'refunded', annulee: 'cancelled', cancelled: 'cancelled', canceled: 'cancelled',
  enattente: 'pending', pending: 'pending', partiellementremboursee: 'partially_refunded',
};

export interface ImportResult {
  ok: boolean;
  error?: string;
  missing?: string[];
  unknown?: string[];
  preview?: Array<Record<string, string>>;
  dryRun?: boolean;
  fileName?: string;
  rows?: number;
  orders?: number;
  inserted?: number;
  updated?: number;
  skipped?: number;
  issues?: Array<{ line: number; message: string }>;
  storeId?: string;
  importId?: string;
}

export const MAX_ROWS = 20000;

/**
 * Importe des commandes. `dryRun` (par défaut) analyse et renvoie un aperçu des
 * lignes interprétées sans rien écrire : l'utilisateur vérifie avant d'importer.
 */
export async function importOrdersCsv(input: {
  env: Env; actor: string; storeId: string; csv: string; fileName?: string; dryRun?: boolean;
}): Promise<ImportResult> {
  const db = await getDb();
  const store = await db.one<{ id: string; name: string; currency: string }>(
    `SELECT id, name, currency FROM stores WHERE id = $1 AND env = $2`, [input.storeId, input.env]);
  if (!store) return { ok: false, error: 'magasin inconnu pour cet environnement' };

  const { header, rows } = parseCsv(input.csv);
  if (header.length === 0) return { ok: false, error: 'fichier vide ou non reconnu (aucun en-tête)' };
  if (rows.length > MAX_ROWS) {
    return { ok: false, error: `fichier trop volumineux : ${rows.length} lignes (maximum ${MAX_ROWS}). Découpez l’export par mois.` };
  }
  const { mapping, missing, unknown } = mapColumns(header, ORDER_COLUMNS);
  if (missing.length > 0) {
    return {
      ok: false,
      error: `colonnes obligatoires absentes : ${missing.join(', ')}`,
      missing,
      unknown,
    };
  }

  const issues: Array<{ line: number; message: string }> = [];
  const orders = new Map<string, {
    remoteId: string; createdAt: string; status: string; channel: string; currency: string;
    gross: number; discount: number; refunds: number; shipping: number; tax: number; cogs: number;
    customer?: { remoteId: string; email?: string | null; name?: string | null; country?: string | null };
    items: Array<{ sku: string; name?: string; qty: number; unitPrice: number; unitCost?: number }>;
  }>();
  const cell = (r: string[], key: string) => (mapping[key] === undefined ? undefined : r[mapping[key]]);

  rows.forEach((r, index) => {
    const line = index + 2; // +1 en-tête, +1 base 1
    const remoteId = (cell(r, 'orderId') ?? '').trim();
    if (!remoteId) { issues.push({ line, message: 'numéro de commande manquant — ligne ignorée' }); return; }
    const createdAt = parseDate(cell(r, 'date'));
    if (!createdAt) { issues.push({ line, message: `date illisible « ${cell(r, 'date') ?? ''} » — ligne ignorée` }); return; }
    const total = parseMoney(cell(r, 'total'));
    if (total === null) { issues.push({ line, message: `montant illisible « ${cell(r, 'total') ?? ''} » — ligne ignorée` }); return; }
    const qty = Math.max(1, Math.round(Number(cell(r, 'qty') ?? 1) || 1));
    const unitCost = parseMoney(cell(r, 'unitCost')) ?? 0;
    const unitPrice = parseMoney(cell(r, 'unitPrice')) ?? total / qty;
    const email = (cell(r, 'customerEmail') ?? '').trim() || null;
    const statusRaw = norm(cell(r, 'status') ?? 'paid');
    const status = STATUS_MAP[statusRaw] ?? (statusRaw || 'paid');

    const existing = orders.get(remoteId);
    if (existing) {
      // Plusieurs lignes = plusieurs articles d'une même commande.
      existing.items.push({ sku: (cell(r, 'sku') ?? '').trim() || 'NON-RENSEIGNE', name: (cell(r, 'sku') ?? '').trim() || undefined, qty, unitPrice, unitCost });
      existing.cogs += unitCost * qty;
    } else {
      const customer = email || cell(r, 'customerName')
        ? { remoteId: email ?? `csv_${remoteId}`, email, name: (cell(r, 'customerName') ?? '').trim() || null, country: (cell(r, 'country') ?? '').trim() || null }
        : undefined;
      orders.set(remoteId, {
        remoteId,
        createdAt: `${createdAt}T12:00:00.000Z`,
        status,
        channel: (cell(r, 'channel') ?? '').trim() || 'Import CSV',
        currency: store.currency,
        gross: total,
        discount: parseMoney(cell(r, 'discount')) ?? 0,
        refunds: parseMoney(cell(r, 'refunds')) ?? 0,
        shipping: parseMoney(cell(r, 'shipping')) ?? 0,
        tax: parseMoney(cell(r, 'tax')) ?? 0,
        cogs: unitCost * qty,
        customer,
        items: [{ sku: (cell(r, 'sku') ?? '').trim() || 'NON-RENSEIGNE', name: (cell(r, 'sku') ?? '').trim() || undefined, qty, unitPrice, unitCost }],
      });
    }
  });

  const preview = Array.from(orders.values()).slice(0, 5).map((o) => ({
    commande: o.remoteId, date: o.createdAt.slice(0, 10), statut: o.status,
    canal: o.channel, total: o.gross.toFixed(2), cout: o.cogs.toFixed(2),
  }));

  if (input.dryRun !== false) {
    return {
      ok: true, dryRun: true, rows: rows.length, orders: orders.size,
      skipped: issues.length, issues: issues.slice(0, 50), preview, unknown,
      inserted: 0, updated: 0, fileName: input.fileName,
    };
  }

  const records = Array.from(orders.values());
  const counts = await persistRecords(input.env, store.id, 'csv', { orders: records });
  const importId = newId('imp');
  await db.query(
    `INSERT INTO imports (id, env, store_id, file_name, rows, orders, inserted, updated, skipped, issues, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
    [importId, input.env, store.id, input.fileName ?? null, rows.length, orders.size,
      counts.ordersInserted, counts.ordersUpdated, issues.length, JSON.stringify(issues.slice(0, 200)), input.actor],
  );
  await audit(input.env, input.actor, 'import.orders', store.id,
    `${input.fileName ?? 'csv'} · ${counts.ordersInserted} créées, ${counts.ordersUpdated} mises à jour, ${issues.length} ignorées`);

  return {
    ok: true, dryRun: false, rows: rows.length, orders: orders.size, inserted: counts.ordersInserted,
    updated: counts.ordersUpdated, skipped: issues.length, issues: issues.slice(0, 50), preview,
    unknown, storeId: store.id, importId, fileName: input.fileName,
  };
}

/** Import du catalogue produits (SKU, nom, prix, coût, stock, seuil). */
export async function importProductsCsv(input: {
  env: Env; actor: string; storeId: string; csv: string; fileName?: string; dryRun?: boolean;
}): Promise<ImportResult> {
  const db = await getDb();
  const store = await db.one<{ id: string }>(`SELECT id FROM stores WHERE id = $1 AND env = $2`, [input.storeId, input.env]);
  if (!store) return { ok: false, error: 'magasin inconnu pour cet environnement' };

  const { header, rows } = parseCsv(input.csv);
  const { mapping, missing, unknown } = mapColumns(header, PRODUCT_COLUMNS);
  if (missing.length > 0) return { ok: false, error: `colonnes obligatoires absentes : ${missing.join(', ')}`, missing, unknown };

  const issues: Array<{ line: number; message: string }> = [];
  const products: Array<{ remoteId: string; sku: string; name: string; price: number; cost: number; stock: number; reorderAt: number }> = [];
  rows.forEach((r, index) => {
    const line = index + 2;
    const cell = (key: string) => (mapping[key] === undefined ? undefined : r[mapping[key]]);
    const sku = (cell('sku') ?? '').trim();
    const name = (cell('name') ?? '').trim();
    const price = parseMoney(cell('price'));
    if (!sku) { issues.push({ line, message: 'SKU manquant' }); return; }
    if (!name) { issues.push({ line, message: `nom manquant pour ${sku}` }); return; }
    if (price === null) { issues.push({ line, message: `prix illisible pour ${sku}` }); return; }
    products.push({
      remoteId: sku, sku, name, price,
      cost: parseMoney(cell('cost')) ?? 0,
      stock: Math.round(Number(cell('stock') ?? 0) || 0),
      reorderAt: Math.round(Number(cell('reorderAt') ?? 0) || Math.max(3, Math.round((Number(cell('stock') ?? 0) || 0) * 0.2))),
    });
  });

  if (input.dryRun !== false) {
    return {
      ok: true, dryRun: true, rows: rows.length, orders: products.length, skipped: issues.length,
      issues: issues.slice(0, 50), unknown,
      preview: products.slice(0, 5).map((p) => ({ sku: p.sku, produit: p.name, prix: p.price.toFixed(2), cout: p.cost.toFixed(2), stock: String(p.stock) })),
    };
  }

  const counts = await persistRecords(input.env, store.id, 'csv', { products });
  const importId = newId('imp');
  await db.query(
    `INSERT INTO imports (id, env, store_id, file_name, rows, orders, inserted, updated, skipped, issues, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
    [importId, input.env, store.id, input.fileName ?? null, rows.length, products.length,
      counts.productsUpserted, 0, issues.length, JSON.stringify(issues.slice(0, 200)), input.actor],
  );
  await audit(input.env, input.actor, 'import.products', store.id, `${input.fileName ?? 'csv'} · ${counts.productsUpserted} produits`);
  return { ok: true, dryRun: false, rows: rows.length, orders: products.length, inserted: counts.productsUpserted, updated: 0, skipped: issues.length, issues: issues.slice(0, 50), unknown, storeId: store.id, importId };
}

export async function importHistory(env: Env, limit = 20) {
  const db = await getDb();
  return db.query<Record<string, unknown>>(
    `SELECT i.id, i.file_name, i.rows, i.orders, i.inserted, i.updated, i.skipped, i.created_at,
            s.name AS store_name, u.name AS author
       FROM imports i JOIN stores s ON s.id = i.store_id LEFT JOIN users u ON u.id = i.created_by
      WHERE i.env = $1 ORDER BY i.created_at DESC LIMIT $2`, [env, limit]);
}
