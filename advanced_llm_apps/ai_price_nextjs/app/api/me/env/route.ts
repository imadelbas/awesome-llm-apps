import type { NextRequest } from 'next/server';
import { body, json, route } from '@/app/api/_ctx';
import { requireUser } from '@/lib/session';
import { audit } from '@/lib/audit';
import { isEnv } from '@/lib/env';

/**
 * Bascule production / simulation : change l'environnement de la **session**
 * (cookie httpOnly) et retire le drapeau de simulation côté serveur.
 * Les données des deux environnements ne sont jamais agrégées ensemble.
 */
export const POST = route(async (req: NextRequest) => {
  const user = await requireUser(req);
  const { env } = await body<{ env?: string }>(req);
  if (!isEnv(env)) return json({ error: 'environnement invalide' }, { status: 400 });
  const { getDb } = await import('@/lib/db');
  const db = await getDb();
  const cookie = (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith('aiprice_session='));
  const sid = cookie ? decodeURIComponent(cookie.split('=')[1]) : '';
  if (sid) await db.query(`UPDATE sessions SET env = $2 WHERE id = $1`, [sid, env]);
  await audit(env, user.id, 'env.switch', env, null);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return json({ env }, {
    headers: { 'Set-Cookie': `aiprice_env=${env}; Path=/; SameSite=Lax; Max-Age=2592000${secure}` },
  });
});
