/**
 * Couche d'accès aux données PostgreSQL.
 *
 * Deux moteurs, un seul contrat SQL :
 *  - `pg` (node-postgres) quand `DATABASE_URL` est défini → PostgreSQL serveur,
 *    pool partagé, utilisé en production et par les tests d'intégration CI.
 *  - `@electric-sql/pglite` sinon → PostgreSQL 19 compilé en WASM, persisté dans
 *    `.data/`. Permission identique, base réelle, zéro installation : la démo
 *    tourne donc hors ligne avec du vrai PostgreSQL (types, jsonb, tableaux,
 *    contraintes, timestamptz).
 *
 * Toutes les requêtes sont paramétrées ($1, $2, …). Le seul SQL construit par
 * concaténation est celui des noms de colonnes, contrôlés par des listes
 * blanches (voir `lib/analytics.ts`).
 */
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type Row = Record<string, unknown>;

export interface Db {
  /** Exécute une requête, ou un lot `[sql, params]` dans une transaction unique. */
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  batch<T = Row>(statements: Array<[string, unknown[]?]>): Promise<T[][]>;
  one<T = Row>(sql: string, params?: unknown[]): Promise<T | null>;
  exec(sql: string): Promise<void>;
  /** Ferme le pool / le moteur embarqué (utile pour les scripts et les tests). */
  close(): Promise<void>;
  engine: 'pg' | 'pglite';
}

const DATA_DIR = process.env.AIPRICE_DATA_DIR || path.join(process.cwd(), '.data');
const STORE_FILE = path.join(DATA_DIR, 'pglite');
const SCHEMA_FILE = path.join(process.cwd(), 'lib', 'schema.sql');

/** Numérique PostgreSQL → number (les numeric arrivent en string côté pg). */
function normalize<T>(rows: Row[]): T[] {
  return rows.map((r) => {
    const out: Row = {};
    for (const [k, v] of Object.entries(r)) {
      if (v === null || v === undefined) out[k] = v;
      else if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && isNumericColumn(k)) out[k] = Number(v);
      else out[k] = v;
    }
    return out as T;
  });
}

const NUMERIC_HINTS = /(^|_)(sum|total|avg|min|max|amount|revenue|gross|profit|cogs|spend|cost|price|cogs|discount|refunds|shipping|tax|roas|mer|cac|aov|budget|cpa|cpc|cpm|ctr|pct|rate|delta|value|balance|units|conversions|clicks|impressions|orders|customers|count|n|tokens|cost_usd|latency_ms|error_count|records)$/i;
function isNumericColumn(k: string): boolean {
  return NUMERIC_HINTS.test(k);
}

/**
 * Instance unique **par processus**. Next.js (Turbopack) peut évaluer un module
 * plusieurs fois (bundles distincts : pages, route handlers, middleware) ; sans
 * ce verrou, deux moteurs PGlite s'ouvriraient sur le même répertoire et ne
 * verraient pas les écritures de l'autre. On ancre donc le singleton et son
 * état sur `globalThis`.
 */
const GLOBAL_KEY = Symbol.for('aiprice.db.v1');
type Holder = { cached: Promise<Db> | null };
const holder: Holder = ((globalThis as unknown as Record<symbol, Holder>)[GLOBAL_KEY] ??= { cached: null });

export function getDb(): Promise<Db> {
  if (!holder.cached) {
    holder.cached = connect();
    // Un échec de connexion ne doit pas rester en cache (base verrouillée, etc.).
    holder.cached.catch(() => { holder.cached = null; });
  }
  return holder.cached;
}

function resetDb(): void {
  holder.cached = null;
}

async function connect(): Promise<Db> {
  if (process.env.DATABASE_URL) {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
    const db: Db = {
      engine: 'pg',
      async query<T>(sql: string, params: unknown[] = []) {
        const res = await pool.query(sql, params);
        return normalize<T>(res.rows);
      },
      async one<T>(sql: string, params: unknown[] = []) {
        const rows = await db.query<T>(sql, params);
        return rows[0] ?? null;
      },
      async batch<T>(statements: Array<[string, unknown[]?]>) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const out: T[][] = [];
          for (const [sql, params] of statements) {
            const res = await client.query(sql, params ?? []);
            out.push(normalize<T>(res.rows));
          }
          await client.query('COMMIT');
          return out;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      async exec(sql: string) {
        await pool.query(sql);
      },
      async close() {
        await pool.end();
        resetDb();
      },
    };
    return db;
  }

  const { PGlite } = await import('@electric-sql/pglite');
  await import('node:fs/promises').then((fs) => fs.mkdir(DATA_DIR, { recursive: true }));
  const lite = await PGlite.create(STORE_FILE);
  const db: Db = {
    engine: 'pglite',
    async query<T>(sql: string, params: unknown[] = []) {
      const res = await lite.query(sql, params as never[]);
      return normalize<T>(res.rows as Row[]);
    },
    async one<T>(sql: string, params: unknown[] = []) {
      const rows = await db.query<T>(sql, params);
      return rows[0] ?? null;
    },
    async batch<T>(statements: Array<[string, unknown[]?]>) {
      const out: T[][] = [];
      for (const [sql, params] of statements) {
        const res = await lite.query(sql, (params ?? []) as never[]);
        out.push(normalize<T>(res.rows as Row[]));
      }
      return out;
    },
    async exec(sql: string) {
      await lite.exec(sql);
    },
    async close() {
      await lite.close();
      resetDb();
    },
  };
  return db;
}

export async function migrate(db?: Db): Promise<void> {
  const d = db ?? (await getDb());
  const sql = await readFile(SCHEMA_FILE, 'utf8');
  await d.exec(sql);
  await d.query(`INSERT INTO schema_version (version) VALUES (1) ON CONFLICT (version) DO NOTHING`);
}

export async function isSeeded(db?: Db): Promise<boolean> {
  const d = db ?? (await getDb());
  const row = await d.one<{ n: number }>(`SELECT count(*)::int AS n FROM stores`);
  return (row?.n ?? 0) > 0;
}

/** Marqueur simple pour éviter de semer deux fois en parallèle. */
export const schemaPath = () => (existsSync(SCHEMA_FILE) ? readFileSync(SCHEMA_FILE, 'utf8').length : 0);
