/**
 * Contexte de requête partagé : filtres globaux, helpers de réponse.
 *
 * Une seule fonction lit la query string et produit un `Filters` — les routes
 * API et les pages serveur utilisent donc **exactement** les mêmes chiffres.
 */
import { NextResponse } from 'next/server';
import type { Filters } from './analytics';
import { isEnv, type Env } from './env';

const list = (v: string | null | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function filtersFrom(url: URL, env: Env): Filters {
  const p = url.searchParams;
  return {
    env,
    period: p.get('period') ?? '30d',
    start: p.get('start') ?? undefined,
    end: p.get('end') ?? undefined,
    stores: list(p.get('stores')),
    channels: list(p.get('channels')),
    platforms: list(p.get('platforms')),
    source: (['connector', 'demo'] as const).includes(p.get('source') as never) ? (p.get('source') as 'connector' | 'demo') : undefined,
  };
}

export function envFrom(url: URL, headerEnv?: string | null): Env {
  const candidate = url.searchParams.get('env') ?? headerEnv ?? 'prod';
  return isEnv(candidate) ? candidate : 'prod';
}

export function json(data: unknown, init?: { status?: number; headers?: Record<string, string> }) {
  return NextResponse.json(data, { status: init?.status ?? 200, headers: init?.headers });
}

/** Erreur métier → réponse JSON normalisée `{ error }`. */
export function fail(status: number, message: string) {
  return NextResponse.json({ error: message, status }, { status });
}

/** Enveloppe un handler : convertit les exceptions `{ status }` en réponses JSON. */
export function route<T extends unknown[]>(handler: (...args: T) => Promise<Response>) {
  return async (...args: T): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (err) {
      const status = (err as { status?: number }).status ?? 500;
      const message = err instanceof Error ? err.message : 'erreur interne';
      if (status >= 500) console.error('[api]', message, err);
      return NextResponse.json({ error: message, status }, { status });
    }
  };
}

export const nowIso = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
