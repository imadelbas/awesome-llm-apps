/**
 * Lecture de session **dans les route handlers**.
 *
 * `lib/auth.ts` s'appuie sur `next/headers` (pages serveur) ; ici on lit le
 * cookie directement sur la requête, ce qui reste testable hors contexte Next.
 */
import { getDb } from './db';
import { audit } from './audit';
import { SESSION_COOKIE, type SessionUser } from './auth';
import { can } from './rbac';
import type { Env } from './env';

export interface CtxUser extends SessionUser {
  permissions: string[];
}

export async function userFromRequest(req: Request): Promise<SessionUser | null> {
  const cookie = req.headers.get('cookie') ?? '';
  const match = cookie.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  const sid = match ? decodeURIComponent(match.slice(SESSION_COOKIE.length + 1)) : null;
  if (!sid) return null;
  const db = await getDb();
  const row = await db.one<{ id: string; name: string; email: string; role: string; stores: string[]; env: Env; expires_at: string }>(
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

export function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

export async function requireUser(req: Request): Promise<SessionUser> {
  const user = await userFromRequest(req);
  if (!user) throw httpError(401, 'authentification requise');
  return user;
}

/** RBAC serveur : le refus est journalisé et le frontend ne fait que refléter. */
export async function requireModule(req: Request, module: string): Promise<SessionUser> {
  const user = await requireUser(req);
  if (!can(user.role, module)) {
    await audit(user.env, user.id, 'rbac.denied', module, `rôle ${user.role}`);
    throw httpError(403, `rôle « ${user.role} » : accès refusé au module « ${module} »`);
  }
  return user;
}

export function cookieHeader(sessionId: string, maxAgeSeconds = 60 * 60 * 12): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export const clearCookieHeader = () => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
