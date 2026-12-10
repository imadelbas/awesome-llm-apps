/**
 * Helpers propres aux route handlers : extraction du contexte (utilisateur,
 * environnement, filtres) pour que chaque route reste une ligne de métier.
 */
import type { NextRequest } from 'next/server';
import { envFrom, filtersFrom, json, route } from '@/lib/http';
import { requireModule, requireUser, userFromRequest } from '@/lib/session';
import type { Env } from '@/lib/env';

export { json, route };

export function url(req: NextRequest): URL {
  return new URL(req.url);
}

export function envOf(req: NextRequest): Env {
  return envFrom(url(req), req.headers.get('x-aiprice-env'));
}

export async function ctx(req: NextRequest, module: string) {
  const user = await requireModule(req, module);
  // Environnement : en-tête/paramètre explicite, sinon celui de la session.
  const explicit = url(req).searchParams.get('env') ?? req.headers.get('x-aiprice-env');
  const env = explicit === 'sim' || explicit === 'prod' ? explicit : user.env;
  const filters = filtersFrom(url(req), env);
  return { user, env, filters: { ...filters, stores: scopeStores(user, filters.stores) } };
}

/**
 * Périmètre magasins du rôle : un manager limité à deux magasins ne peut pas
 * élargir ses agrégats via l'URL. « * » = tous les magasins.
 */
export function scopeStores(user: { stores: string[] }, requested?: string[]): string[] {
  if (user.stores.includes('*')) return requested ?? [];
  const allowed = new Set(user.stores);
  const wanted = (requested ?? []).filter((s) => allowed.has(s));
  return wanted.length ? wanted : user.stores;
}

/** Variante sans permission : session seulement (données du compte). */
export async function me(req: NextRequest) {
  return requireUser(req);
}

export async function body<T = Record<string, unknown>>(req: NextRequest): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

/** Action décidée par l'utilisateur authentifié : jamais par le corps de la requête. */
export const actorOf = (user: { id: string }) => user.id;
