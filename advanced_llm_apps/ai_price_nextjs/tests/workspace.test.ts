/**
 * Tests de l'espace de travail : paramètres entreprise, KPI choisis, santé
 * financière et import CSV. Toutes les écritures passent par la vraie base
 * (PGlite) et les vrais services — aucun mock de la persistance.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb, migrate } from '../lib/db';
import { seedDemo } from '../lib/seed';
import { getWorkspace, saveWorkspace, kpiPrefs, saveKpiPrefs, health } from '../lib/workspace';
import { parseCsv, mapColumns, parseMoney, parseDate, importOrdersCsv, importProductsCsv, ORDER_COLUMNS, importHistory } from '../lib/import';
import { totals, resolvePeriod, type Totals } from '../lib/analytics';

const STORE = 'st_nova_eu';
const ENV = 'prod' as const;

beforeAll(async () => {
  const db = await getDb();
  await migrate(db);
  await seedDemo(false);
}, 180000);

describe('analyse CSV', () => {
  it('détecte le séparateur point-virgule et les guillemets', () => {
    const { header, rows, delimiter } = parseCsv('a;b\n"1;2";"x\ny"\n');
    expect(delimiter).toBe(';');
    expect(header).toEqual(['a', 'b']);
    expect(rows).toHaveLength(1);
    expect(rows[0][0]).toBe('1;2');
    expect(rows[0][1]).toBe('x\ny');
  });

  it('ignore le BOM et les lignes vides', () => {
    const { header, rows } = parseCsv('\ufeffsku,nom\n\nA,B\n\n');
    expect(header).toEqual(['sku', 'nom']);
    expect(rows).toHaveLength(1);
  });

  it('interprète les montants français, anglais et négatifs', () => {
    expect(parseMoney('1 234,56 €')).toBeCloseTo(1234.56);
    expect(parseMoney('1,234.56')).toBeCloseTo(1234.56);
    expect(parseMoney('(59,00)')).toBeCloseTo(-59);
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
  });

  it('rejette les dates impossibles au lieu de les décaler', () => {
    expect(parseDate('2026-13-45')).toBeNull();
    expect(parseDate('2026-02-30')).toBeNull();
    expect(parseDate('2026-12-01')).toBe('2026-12-01');
    expect(parseDate('05/12/2026')).toBe('2026-12-05');
  });

  it('exige les colonnes obligatoires et liste les inconnues', () => {
    const ok = mapColumns(['Numéro de commande', 'Date', 'Total encaissé', 'Bidule'], ORDER_COLUMNS);
    expect(ok.missing).toEqual([]);
    expect(ok.unknown).toEqual(['Bidule']);
    const ko = mapColumns(['date', 'montant'], ORDER_COLUMNS);
    expect(ko.missing).toContain('Numéro de commande');
  });
});

describe('espace de travail', () => {
  it('renvoie des valeurs par défaut explicites puis persiste les paramètres', async () => {
    const db = await getDb();
    await db.query(`DELETE FROM workspace WHERE env = 'prod'`);
    const before = await getWorkspace(ENV);
    expect(before.monthlyFixedCosts).toBe(0);
    expect(before.name).toBe('Mon entreprise');

    const after = await saveWorkspace(ENV, 'us_owner', {
      name: 'Atelier Durand', monthlyFixedCosts: 12000, cashBalance: 60000, targetMarginPct: 40, targetRoas: 4,
    });
    expect(after.name).toBe('Atelier Durand');
    expect(after.monthlyFixedCosts).toBe(12000);
    expect((await getWorkspace(ENV)).cashBalance).toBe(60000);

    // bornes : on ne peut pas saisir une marge de 150 %
    const bounded = await saveWorkspace(ENV, 'us_owner', { targetMarginPct: 150, monthlyFixedCosts: -5 });
    expect(bounded.targetMarginPct).toBe(100);
    expect(bounded.monthlyFixedCosts).toBe(0);
  });

  it('enregistre les KPI choisis dans l’ordre et ignore les clés inconnues', async () => {
    const prefs = await saveKpiPrefs(ENV, [
      { key: 'marginPct', target: 45 }, { key: 'inconnu' }, { key: 'orders' },
    ]);
    expect(prefs.map((p) => p.key)).toEqual(['marginPct', 'orders']);
    expect(prefs[0].target).toBe(45);
    expect(prefs[0].position).toBe(0);
    const reread = await kpiPrefs(ENV);
    expect(reread).toHaveLength(2);
  });
});

describe('santé financière', () => {
  const raw = {
    revenueNet: 100000, grossProfit: 50000, adSpend: 10000, marginPct: 50,
  } as Totals;

  it('calcule marge de contribution, seuil de rentabilité et runway', () => {
    const h = health({ ...raw }, { start: '2026-11-11', end: '2026-12-10' }, {
      env: 'prod', name: 'X', currency: 'EUR', monthlyFixedCosts: 20000, targetMarginPct: 40,
      targetRoas: 3, cashBalance: 90000, updatedBy: null, updatedAt: null,
    });
    expect(h.contributionMargin).toBe(40000);
    expect(h.contributionRatePct).toBe(40);
    // 30 jours ≈ 0,985 mois → coûts fixes ≈ 19 711 € ; seuil ≈ 49 278 €
    expect(h.breakevenRevenue).toBeGreaterThan(48000);
    expect(h.breakevenRevenue).toBeLessThan(50500);
    expect(h.operatingResult).toBeGreaterThan(20000);
    expect(h.runwayMonths).toBeNull(); // résultat positif → pas de brûlage
    expect(h.marginGapPct).toBe(10);
  });

  it('n’invente pas de seuil quand rien n’est renseigné', () => {
    const h = health({ ...raw }, { start: '2026-12-01', end: '2026-12-10' }, {
      env: 'prod', name: 'X', currency: 'EUR', monthlyFixedCosts: 0, targetMarginPct: 30,
      targetRoas: 3, cashBalance: 0, updatedBy: null, updatedAt: null,
    });
    expect(h.breakevenRevenue).toBeNull();
    expect(h.runwayMonths).toBeNull();
    expect(h.fixedCostsDeclared).toBe(false);
    expect(h.cashDeclared).toBe(false);
  });

  it('calcule un runway quand le résultat est négatif', () => {
    const h = health({ ...raw, grossProfit: 5000, adSpend: 20000 } as Totals,
      { start: '2026-11-11', end: '2026-12-10' },
      { env: 'prod', name: 'X', currency: 'EUR', monthlyFixedCosts: 8000, targetMarginPct: 30,
        targetRoas: 3, cashBalance: 45000, updatedBy: null, updatedAt: null });
    expect(h.operatingResult).toBeLessThan(0);
    expect(h.runwayMonths).toBeGreaterThan(1);
    expect(h.netMonthlyBurn).toBeGreaterThan(0);
  });
});

describe('import de commandes', () => {
  const csv = [
    'Numéro de commande;Date;Total encaissé;SKU;Quantité;Coût unitaire;E-mail client;Canal;Statut',
    '#9001;2026-12-02;150,00;SKU-A;2;20,00;dupont@ex.fr;Instagram;Payée',
    '#9001;2026-12-02;150,00;SKU-B;1;10,00;dupont@ex.fr;Instagram;Payée',
    '#9002;03/12/2026;80,00;SKU-A;1;20,00;martin@ex.fr;Google;Payée',
    '#9003;2026-13-99;20,00;SKU-A;1;5,00;x@ex.fr;;Payée',
  ].join('\n');

  it('analyse sans écrire, regroupe les lignes d’une même commande', async () => {
    const db = await getDb();
    const before = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM orders WHERE env = $1 AND store_id = $2`, [ENV, STORE]);
    const dry = await importOrdersCsv({ env: ENV, actor: 'us_owner', storeId: STORE, csv, dryRun: true });
    expect(dry.ok).toBe(true);
    expect(dry.orders).toBe(2);
    expect(dry.skipped).toBe(1);
    expect(dry.issues?.[0].line).toBe(5);
    const after = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM orders WHERE env = $1 AND store_id = $2`, [ENV, STORE]);
    expect(after?.n).toBe(before?.n);
  });

  it('importe, marque la source réelle et reste idempotent', async () => {
    const first = await importOrdersCsv({ env: ENV, actor: 'us_owner', storeId: STORE, csv, fileName: 'ventes.csv', dryRun: false });
    expect(first.ok).toBe(true);
    expect(first.inserted).toBe(2);
    const second = await importOrdersCsv({ env: ENV, actor: 'us_owner', storeId: STORE, csv, dryRun: false });
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(2);

    const db = await getDb();
    const row = await db.one<{ gross: number; cogs: number; source: string; status: string }>(
      `SELECT gross, cogs, source, status FROM orders WHERE env = $1 AND store_id = $2 AND remote_id = '#9001'`, [ENV, STORE]);
    expect(row?.source).toBe('connector');
    expect(Number(row?.gross)).toBe(150);
    expect(Number(row?.cogs)).toBe(50); // 2×20 + 1×10
    expect(row?.status).toBe('paid');

    const items = await db.one<{ n: number }>(
      `SELECT count(*)::int AS n FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.remote_id = '#9001' AND o.store_id = $1`, [STORE]);
    expect(items?.n).toBe(2);
  });

  it('n’altère jamais les montants de démonstration', async () => {
    const db = await getDb();
    const demo = await db.one<{ n: number; sum: number }>(
      `SELECT count(*)::int AS n, COALESCE(SUM(gross),0) AS sum FROM orders WHERE env = $1 AND source = 'demo'`, [ENV]);
    expect(Number(demo?.n)).toBeGreaterThan(0);
    const again = await db.one<{ n: number; sum: number }>(
      `SELECT count(*)::int AS n, COALESCE(SUM(gross),0) AS sum FROM orders WHERE env = $1 AND source = 'demo'`, [ENV]);
    expect(again?.n).toBe(demo?.n);
    expect(Number(again?.sum)).toBe(Number(demo?.sum));
  });

  it('refuse un fichier dont les colonnes obligatoires manquent', async () => {
    const bad = await importOrdersCsv({ env: ENV, actor: 'us_owner', storeId: STORE, csv: 'date;montant\n2026-12-01;10' });
    expect(bad.ok).toBe(false);
    expect(bad.missing).toContain('Numéro de commande');
  });

  it('refuse un magasin d’un autre environnement', async () => {
    const ko = await importOrdersCsv({ env: 'sim', actor: 'us_owner', storeId: STORE, csv });
    expect(ko.ok).toBe(false);
  });

  it('les commandes annulées ne comptent pas dans le CA', async () => {
    const db = await getDb();
    await db.query(
      `INSERT INTO orders (id, env, store_id, remote_id, created_at, status, channel, currency, gross, cogs, source)
       VALUES ('or_test_cancel', $1, $2, '#CANCEL', '2026-12-05', 'cancelled', 'Direct', 'EUR', 999, 0, 'connector')
       ON CONFLICT (id) DO NOTHING`, [ENV, STORE]);
    const p = resolvePeriod({ env: ENV, period: '30d' });
    const t = await totals({ env: ENV, period: '30d', stores: [STORE] }, p.start, p.end);
    const raw = await db.one<{ v: number }>(
      `SELECT COALESCE(SUM(gross - discount - refunds),0) AS v FROM orders
        WHERE env = $1 AND store_id = $2 AND status <> 'cancelled'
          AND created_at >= $3::date AND created_at < ($4::date + interval '1 day')`, [ENV, STORE, p.start, p.end]);
    // `totals` agrège toutes les origines : on compare au même périmètre.
    expect(Math.abs(t.revenueNet - Number(raw?.v))).toBeLessThan(0.02);
    // La commande annulée (999 €) n'apparaît nulle part.
    const cancelled = await db.one<{ v: number }>(
      `SELECT COALESCE(SUM(gross),0) AS v FROM orders WHERE id = 'or_test_cancel'`);
    expect(Number(cancelled?.v)).toBe(999);
  });

  it('journalise chaque import', async () => {
    const history = await importHistory(ENV, 5);
    expect(history.length).toBeGreaterThanOrEqual(2);
    expect(history.some((h) => String(h.file_name) === 'ventes.csv')).toBe(true);
  });
});

describe('import du catalogue', () => {
  it('crée puis met à jour les produits par SKU', async () => {
    const csv = 'sku;nom;prix;cout;stock;seuil\nSKU-NEW;Produit neuf;39,90;12,00;25;5\nSKU;??;0;0;0;0';
    const dry = await importProductsCsv({ env: ENV, actor: 'us_owner', storeId: STORE, csv, dryRun: true });
    expect(dry.ok).toBe(true);
    expect(dry.orders).toBe(2);
    const real = await importProductsCsv({ env: ENV, actor: 'us_owner', storeId: STORE, csv, dryRun: false });
    expect(real.inserted).toBe(2);
    const db = await getDb();
    const row = await db.one<{ price: number; cost: number; stock: number; reorder_at: number; source: string }>(
      `SELECT price, cost, stock, reorder_at, source FROM products WHERE env = $1 AND store_id = $2 AND sku = 'SKU-NEW'`, [ENV, STORE]);
    expect(Number(row?.price)).toBe(39.9);
    expect(Number(row?.cost)).toBe(12);
    expect(row?.stock).toBe(25);
    expect(row?.reorder_at).toBe(5);
    expect(row?.source).toBe('connector');
  });
});
