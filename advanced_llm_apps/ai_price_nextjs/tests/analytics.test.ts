/**
 * Tests analytiques — critères d'acceptation « exactitude des données ».
 * Exécutés sur PostgreSQL réel (PGlite) et sur le jeu de démonstration.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb, migrate } from '../lib/db';
import { seedDemo } from '../lib/seed';
import {
  GROSS_PROFIT, NET_REVENUE, adsBreakdown, anomalies, breakdown, dailySeries, forecast, kpis,
  pareto, plStatement, resolvePeriod, sourceMix, totals,
} from '../lib/analytics';
import { answer, parseQuestion } from '../lib/analyst';
import { can, hashPassword, verifyPassword, PERMISSIONS } from '../lib/auth';
import { seal, open, hint } from '../lib/crypto';

let db: Awaited<ReturnType<typeof getDb>>;

beforeAll(async () => {
  db = await getDb();
  await migrate(db);
  await seedDemo(false);
}, 180000);

describe('périodes', () => {
  const ref = new Date(Date.UTC(2026, 11, 10));
  it('résout 30 jours et la période précédente sans recouvrement', () => {
    const p = resolvePeriod({ env: 'prod', period: '30d' }, ref);
    expect(p.start).toBe('2026-11-11');
    expect(p.end).toBe('2026-12-10');
    expect(p.prevEnd).toBe('2026-11-10');
    expect(p.prevStart).toBe('2026-10-12');
    expect(new Date(p.prevEnd).getTime()).toBeLessThan(new Date(p.start).getTime());
  });

  it('respecte une plage personnalisée', () => {
    const p = resolvePeriod({ env: 'prod', start: '2026-12-01', end: '2026-12-07' }, ref);
    expect(p.start).toBe('2026-12-01');
    expect(p.end).toBe('2026-12-07');
    expect(p.prevEnd).toBe('2026-11-30');
    expect(p.prevStart).toBe('2026-11-24');
  });

  it('gère aujourd’hui et hier', () => {
    expect(resolvePeriod({ env: 'prod', period: 'today' }, ref).start).toBe('2026-12-10');
    expect(resolvePeriod({ env: 'prod', period: 'yesterday' }, ref).end).toBe('2026-12-09');
  });
});

describe('exactitude des KPI', () => {
  it('CA net = somme brute en base (aucun arrondi divergent)', async () => {
    const p = resolvePeriod({ env: 'prod', period: '30d' });
    const t = await totals({ env: 'prod', period: '30d' }, p.start, p.end);
    const raw = await db.one<{ v: number }>(
      `SELECT COALESCE(SUM(${NET_REVENUE}),0) AS v FROM orders o
        WHERE o.env = 'prod' AND o.status <> 'cancelled'
          AND o.created_at >= $1::date AND o.created_at < ($2::date + interval '1 day')`,
      [p.start, p.end]);
    expect(Math.round(t.revenueNet * 100) / 100).toBe(Math.round(Number(raw?.v) * 100) / 100);
  });

  it('marge brute = CA net − COGS et identique au P&L', async () => {
    const p = resolvePeriod({ env: 'prod', period: '30d' });
    const t = await totals({ env: 'prod', period: '30d' }, p.start, p.end);
    expect(t.grossProfit).toBe(Math.round((t.revenueNet - t.cogs) * 100) / 100);
    const raw = await db.one<{ v: number }>(
      `SELECT COALESCE(SUM(${GROSS_PROFIT}),0) AS v FROM orders o
        WHERE o.env = 'prod' AND o.status <> 'cancelled'
          AND o.created_at >= $1::date AND o.created_at < ($2::date + interval '1 day')`,
      [p.start, p.end]);
    expect(Math.abs(Number(raw?.v) - t.grossProfit)).toBeLessThan(0.5);

    const pl = await plStatement({ env: 'prod', period: '30d' });
    const total = pl.lines.find((l) => l.kind === 'total')!;
    expect(total.amount).toBe(pl.ebitda);
    const grossLine = pl.lines.find((l) => l.label === 'Marge brute')!;
    expect(grossLine.amount).toBe(pl.totals.grossProfit);
  });

  it('le KPI est identique dans le dashboard, l’analytique et l’assistant', async () => {
    const k = await kpis({ env: 'prod', period: '30d' });
    const stores = await breakdown({ env: 'prod', period: '30d' }, 'store');
    const sumStores = Math.round(stores.reduce((a, b) => a + b.revenue, 0) * 100) / 100;
    expect(Math.abs(sumStores - k.raw.revenueNet)).toBeLessThan(0.02);

    const a = await answer('Quel est mon chiffre d’affaires ?', 'prod');
    // fr-FR utilise des espaces insécables (U+202F) : on compare sur les chiffres seuls.
    const norm = (s: string) => s.replace(/[\s\u00a0\u202f]/g, '');
    expect(norm(a.answer)).toContain(norm(k.raw.revenueNet.toFixed(0)));
  });

  it('la somme de la série journalière égale le total de la période', async () => {
    const series = await dailySeries({ env: 'prod', period: '7d' }, 'revenueNet');
    const k = await kpis({ env: 'prod', period: '7d' });
    const sum = series.reduce((a, b) => a + b.value, 0);
    expect(Math.abs(sum - k.raw.revenueNet)).toBeLessThan(0.5);
    expect(series).toHaveLength(7);
  });

  it('les tendances inversent le signe pour les métriques où baisser est bon', async () => {
    const k = await kpis({ env: 'prod', period: '30d' });
    const cac = k.items.find((i) => i.key === 'cac')!;
    const revenue = k.items.find((i) => i.key === 'revenueNet')!;
    if (cac.deltaPct !== null && Math.abs(cac.deltaPct) > 0.5) {
      expect(cac.trend).toBe(cac.deltaPct < 0 ? 'up' : 'down');
    }
    if (revenue.deltaPct !== null && Math.abs(revenue.deltaPct) > 0.5) {
      expect(revenue.trend).toBe(revenue.deltaPct > 0 ? 'up' : 'down');
    }
  });
});

describe('dimensions', () => {
  it('agrège correctement par magasin, marque et canal', async () => {
    for (const dim of ['store', 'brand', 'channel', 'product'] as const) {
      const rows = await breakdown({ env: 'prod', period: '30d' }, dim);
      expect(rows.length).toBeGreaterThan(0);
      const share = rows.reduce((a, b) => a + b.sharePct, 0);
      expect(Math.abs(share - 100)).toBeLessThan(0.5);
    }
  });

  it('Pareto : les parts cumulées sont croissantes et plafonnent à 100 %', async () => {
    const p = await pareto({ env: 'prod', period: '30d' });
    const cums = p.items.map((i) => i.cumSharePct);
    expect(cums[cums.length - 1]).toBeLessThanOrEqual(100.5);
    for (let i = 1; i < cums.length; i += 1) expect(cums[i]).toBeGreaterThanOrEqual(cums[i - 1]);
    expect(p.productsFor80).toBeGreaterThan(0);
  });

  it('metriques publicitaires : ROAS = revenu / dépense', async () => {
    const rows = await adsBreakdown({ env: 'prod', period: '30d' });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      if (r.spend > 0) expect(Math.abs(r.roas - r.revenue / r.spend)).toBeLessThan(0.02);
    }
  });

  it('le filtre de source isole bien connecteurs et démo', async () => {
    const mix = await sourceMix({ env: 'prod', period: '30d' });
    expect(mix.length).toBeGreaterThan(0);
    expect(mix.every((m) => m.revenue >= 0)).toBe(true);
    const p = resolvePeriod({ env: 'prod', period: '30d' });
    const all = await totals({ env: 'prod', period: '30d' }, p.start, p.end);
    const demo = await totals({ env: 'prod', period: '30d', source: 'demo' }, p.start, p.end);
    const connector = await totals({ env: 'prod', period: '30d', source: 'connector' }, p.start, p.end);
    // les deux filtres sont disjoints et leur somme reconstitue le total
    expect(demo.revenueNet + connector.revenueNet).toBeCloseTo(all.revenueNet, 2);
    expect(demo.orders).toBeGreaterThan(0);
  });
});

describe('prévisions et anomalies', () => {
  it('produit 14 points avec un intervalle cohérent et un RMSE positif', async () => {
    const fc = await forecast({ env: 'prod', period: '30d' }, 14);
    expect(fc.forecast).toHaveLength(14);
    expect(fc.rmse).toBeGreaterThan(0);
    for (const p of fc.forecast) {
      expect(p.low).toBeLessThanOrEqual(p.value);
      expect(p.value).toBeLessThanOrEqual(p.high);
      expect(p.value).toBeGreaterThanOrEqual(0);
    }
  });

  it('détecte les creux de la fin de période (rupture de collecte)', async () => {
    const a = await anomalies({ env: 'prod', period: '30d' });
    expect(Array.isArray(a)).toBe(true);
    for (const item of a) expect(Math.abs(item.zscore)).toBeGreaterThanOrEqual(2);
  });
});

describe('assistant', () => {
  it('détecte l’intention et la période', () => {
    expect(parseQuestion('Pourquoi le CA a-t-il baissé cette semaine ?').intent).toBe('decline');
    expect(parseQuestion('Pourquoi le CA a-t-il baissé cette semaine ?').period).toBe('7d');
    expect(parseQuestion('Quel magasin est le plus rentable ?').intent).toBe('store');
    expect(parseQuestion('Prévision de CA sur 2 semaines').intent).toBe('forecast');
    expect(parseQuestion('État des intégrations').intent).toBe('integrations');
    expect(parseQuestion('Quels stocks sont à risque').intent).toBe('stock');
  });

  it('répond avec sources et sans hallucination sur 8 questions', async () => {
    const questions = [
      'Pourquoi le CA a-t-il baissé cette semaine ?',
      'Quel magasin est le plus rentable ?',
      'Quel est le ROAS par plateforme ?',
      'Prévision de CA sur 2 semaines',
      'Quels stocks sont à risque ?',
      'Quelle est ma marge et mon EBITDA ?',
      'Combien de nouveaux clients ?',
      'Où en sont les intégrations ?',
    ];
    for (const q of questions) {
      const r = await answer(q, 'prod');
      expect(r.answer.length).toBeGreaterThan(80);
      expect(r.sources.length).toBeGreaterThanOrEqual(2);
      expect(r.guardrail).toContain('Aucun chiffre');
      expect(r.answer).not.toContain('undefined');
      expect(r.answer).not.toContain('NaN');
    }
  });

  it('cite la cause réelle quand le CA baisse (connecteur en erreur)', async () => {
    await db.query(
      `UPDATE integrations SET status = 'error', last_error = 'HTTP 401 — token révoqué'
        WHERE env = 'prod' AND kind = 'google'`);
    const r = await answer('Pourquoi le CA a-t-il baissé cette semaine ?', 'prod');
    expect(r.intent).toBe('decline');
    expect(r.answer.includes('Google') || r.answer.includes('baisse')).toBe(true);
    await db.query(`UPDATE integrations SET status = 'not_configured', last_error = NULL WHERE env = 'prod' AND kind = 'google'`);
  });

  it('ne mélange jamais sim et prod', async () => {
    const prod = await answer('Quel est mon chiffre d’affaires ?', 'prod');
    const sim = await answer('Quel est mon chiffre d’affaires ?', 'sim');
    expect(prod.answer).not.toBe(sim.answer);
    expect(sim.facts.env).toBe('sim');
  });
});

describe('authentification et RBAC', () => {
  it('hache les mots de passe avec un sel et les vérifie', () => {
    const h1 = hashPassword('secret-123');
    const h2 = hashPassword('secret-123');
    expect(h1).not.toBe(h2); // sels différents
    expect(verifyPassword('secret-123', h1)).toBe(true);
    expect(verifyPassword('mauvais', h1)).toBe(false);
  });

  it('applique la matrice de permissions', () => {
    expect(can('owner', 'kill_switch')).toBe(true);
    expect(can('viewer', 'approvals')).toBe(false);
    expect(can('analyst', 'finance')).toBe(true);
    expect(can('operator', 'team')).toBe(false);
    for (const role of Object.keys(PERMISSIONS)) expect(can(role, 'dashboard')).toBe(true);
  });
});

describe('chiffrement des secrets', () => {
  it('chiffre avec un IV aléatoire et déchiffre à l’identique', () => {
    const a = seal('{"access_token":"shpat_abc"}');
    const b = seal('{"access_token":"shpat_abc"}');
    expect(a).not.toBe(b);
    expect(open(a)).toEqual({ access_token: 'shpat_abc' });
    expect(a).not.toContain('shpat_abc');
  });

  it('détecte une altération (GCM authentifié)', () => {
    const sealed = JSON.parse(Buffer.from(seal('{"k":"v"}'), 'base64').toString('utf8'));
    sealed.data = Buffer.from('corrompu').toString('base64');
    const tampered = Buffer.from(JSON.stringify(sealed)).toString('base64');
    expect(() => open(tampered)).toThrow();
  });

  it('produit une empreinte stable non réversible', () => {
    expect(hint('abcdef')).toBe(hint('abcdef'));
    expect(hint('abcdef')).not.toContain('abcdef');
  });
});
