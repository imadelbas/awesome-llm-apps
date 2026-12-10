import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { importHistory, importOrdersCsv, importProductsCsv, MAX_ROWS } from '@/lib/import';

/** Import de données réelles (CSV) : analyse d'abord, écriture ensuite. */

const MAX_BYTES = 6 * 1024 * 1024;

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'integrations');
  return json({ history: await importHistory(env), maxRows: MAX_ROWS });
});

export const POST = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'integrations');
  const input = await body<{ kind?: string; storeId?: string; csv?: string; fileName?: string; commit?: boolean }>(req);
  if (!input.storeId) return json({ error: 'magasin requis', status: 400 }, { status: 400 });
  if (typeof input.csv !== 'string' || input.csv.trim() === '') return json({ error: 'fichier vide', status: 400 }, { status: 400 });
  if (Buffer.byteLength(input.csv, 'utf8') > MAX_BYTES) {
    return json({ error: 'fichier trop volumineux (6 Mo maximum par import)', status: 413 }, { status: 413 });
  }
  const params = {
    env, actor: user.id, storeId: input.storeId, csv: input.csv,
    fileName: input.fileName?.slice(0, 160), dryRun: input.commit !== true,
  };
  const result = input.kind === 'products'
    ? await importProductsCsv(params)
    : await importOrdersCsv(params);
  return json(result, { status: result.ok ? 200 : 400 });
});
