/** Journal d'audit — une fonction, utilisée par toutes les routes sensibles. */
import { getDb } from './db';

export async function audit(
  env: string,
  actor: string,
  action: string,
  target?: string | null,
  detail?: string | null,
): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO audit_log (env, actor, action, target, detail) VALUES ($1,$2,$3,$4,$5)`,
    [env, actor, action, target ?? null, detail ?? null],
  );
}

export async function listAudit(env: string, limit = 200) {
  const db = await getDb();
  return db.query(
    `SELECT id, to_char(at, 'YYYY-MM-DD"T"HH24:MI:SSOF') AS at, actor, action, target, detail
       FROM audit_log WHERE env = $1 ORDER BY id DESC LIMIT $2`, [env, limit]);
}
