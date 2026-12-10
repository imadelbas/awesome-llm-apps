/**
 * Authentification & RBAC.
 *
 * Sessions opaques stockées en base (cookie httpOnly + SameSite=Lax), hachage
 * scrypt des mots de passe. Le RBAC est vérifié **côté serveur** dans chaque
 * route handler : le frontend ne fait que masquer ce que le serveur refuse déjà.
 * Toute action refusée est journalisée dans `audit_log`.
 */
import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { getDb } from './db';
import { audit } from './audit';
import { can, PERMISSIONS } from './rbac';

export { PERMISSIONS, can, ROLES } from './rbac';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: string;
  stores: string[];
  env: 'prod' | 'sim';
}

export const SESSION_COOKIE = 'aiprice_session';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

export async function createSession(userId: string, env: 'prod' | 'sim' = 'prod'): Promise<string> {
  const db = await getDb();
  const id = 'sess_' + crypto.randomBytes(24).toString('hex');
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 12);
  await db.query(
    `INSERT INTO sessions (id, user_id, env, expires_at) VALUES ($1, $2, $3, $4)`,
    [id, userId, env, expires.toISOString()],
  );
  return id;
}

export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const sid = jar.get(SESSION_COOKIE)?.value;
  if (!sid) return null;
  const db = await getDb();
  const row = await db.one<{ id: string; name: string; email: string; role: string; stores: string[]; env: 'prod' | 'sim'; expires_at: string }>(
    `SELECT u.id, u.name, u.email, u.role, u.stores, s.env, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1`, [sid]);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.query(`DELETE FROM sessions WHERE id = $1`, [sid]);
    return null;
  }
  return { id: row.id, name: row.name, email: row.email, role: row.role, stores: row.stores, env: row.env };
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Exige une session valide ; renvoie 401 sinon. */
export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw new HttpError(401, 'authentification requise');
  return user;
}

/** Exige une session **et** la permission du module ; journalise les refus. */
export async function require(module: string): Promise<SessionUser> {
  const user = await requireUser();
  if (!can(user.role, module)) {
    await audit(user.env, user.id, 'rbac.denied', module, `rôle ${user.role}`);
    throw new HttpError(403, `rôle « ${user.role} » : accès refusé au module « ${module} »`);
  }
  return user;
}

export async function login(email: string, password: string, env: 'prod' | 'sim' = 'prod'): Promise<string> {
  const db = await getDb();
  const user = await db.one<{ id: string; password_hash: string }>(
    `SELECT id, password_hash FROM users WHERE lower(email) = lower($1)`, [email]);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, 'identifiants invalides');
  }
  const sid = await createSession(user.id, env);
  await db.query(`INSERT INTO audit_log (env, actor, action, target, detail) VALUES ($1,$2,$3,$4,$5)`,
    [env, user.id, 'auth.login', user.id, null]);
  return sid;
}

export async function logout(): Promise<void> {
  const jar = await cookies();
  const sid = jar.get(SESSION_COOKIE)?.value;
  if (!sid) return;
  const db = await getDb();
  await db.query(`DELETE FROM sessions WHERE id = $1`, [sid]);
}

export function allowedStoreIds(user: SessionUser, all: string[]): string[] {
  if (user.stores.includes('*')) return all;
  return all.filter((s) => user.stores.includes(s));
}
