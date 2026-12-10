/**
 * Contexte des pages serveur : session, environnement (cookie), filtres.
 * Les pages rendent des données **déjà agrégées côté serveur** ; aucune requête
 * n'est refaite côté navigateur, donc aucune divergence de chiffres.
 */
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { currentUser, type SessionUser } from './auth';
import { audit } from './audit';
import { can } from './rbac';
import type { Filters } from './analytics';
import { isEnv, type Env } from './env';

export const ENV_COOKIE = 'aiprice_env';

export async function sessionEnv(): Promise<Env> {
  const jar = await cookies();
  const value = jar.get(ENV_COOKIE)?.value;
  return isEnv(value) ? value : 'prod';
}

export interface PageCtx {
  user: SessionUser;
  env: Env;
  filters: Filters;
  search: Record<string, string>;
}

const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(',') : v ?? undefined);

export function filtersFor(env: Env, search: Record<string, string | string[] | undefined> = {}): Filters {
  const split = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    env,
    period: pick(search.period) ?? '30d',
    start: pick(search.start) || undefined,
    end: pick(search.end) || undefined,
    stores: split(pick(search.stores)),
    channels: split(pick(search.channels)),
    platforms: split(pick(search.platforms)),
    source: (pick(search.source) as 'connector' | 'demo' | undefined) || undefined,
  };
}

/**
 * Garde de page : sans session → /login ; sans permission → bandeau 403.
 * Le contrôle est le même que celui des routes API (`can`).
 */
export async function pageCtx(
  module: string,
  search: Record<string, string | string[] | undefined> = {},
): Promise<PageCtx> {
  const user = await currentUser();
  if (!user) redirect('/login');
  // Première visite d'un compte : schéma + démo garantis avant tout rendu.
  if (module !== 'login') {
    const { migrate } = await import('./db');
    const { seedDemo } = await import('./seed');
    await migrate();
    await seedDemo(false);
  }
  if (!can(user.role, module)) {
    // Refus explicite (pages) — la trace d'audit est écrite par la route API
    // équivalente et ici aussi, pour ne jamais perdre la tentative.
    await audit(user.env, user.id, 'rbac.denied', module, `page refusée (rôle ${user.role})`);
    redirect(`/acces-refuse?module=${encodeURIComponent(module)}`);
  }
  const env = user.env;
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(search)) flat[k] = pick(v) ?? '';
  const filters = filtersFor(env, search);
  // Périmètre magasins : jamais élargi par l'URL.
  if (!user.stores.includes('*')) {
    const allowed = new Set(user.stores);
    const wanted = (filters.stores ?? []).filter((s) => allowed.has(s));
    filters.stores = wanted.length ? wanted : user.stores;
  }
  return { user: { ...user, env }, env, filters, search: flat };
}

export function filterQuery(f: Filters): string {
  const q = new URLSearchParams();
  if (f.period) q.set('period', f.period);
  if (f.start) q.set('start', f.start);
  if (f.end) q.set('end', f.end);
  if (f.stores?.length) q.set('stores', f.stores.join(','));
  if (f.channels?.length) q.set('channels', f.channels.join(','));
  if (f.platforms?.length) q.set('platforms', f.platforms.join(','));
  if (f.source) q.set('source', f.source);
  return q.toString();
}
