import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { integrationsView, syncEverything, syncIntegration } from '@/lib/services';
import { saveIntegrationCredentials, testIntegration } from '@/lib/sync';

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'integrations');
  return json(await integrationsView(env));
});

/**
 * Actions d'intégration :
 *  - `save`   : credentials chiffrés (AES-256-GCM) et champs publics seulement ;
 *  - `test`   : appel réel au fournisseur ;
 *  - `sync`   : synchronisation incrémentale (curseur) ;
 *  - `sync_all`.
 */
export const POST = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'integrations');
  const input = await body<{
    action?: string; id?: string; kind?: string; name?: string; storeId?: string | null;
    config?: Record<string, unknown>; secrets?: Record<string, string>;
  }>(req);
  if (input.action === 'save') {
    if (!input.kind || !input.name) return json({ error: 'type et nom requis' }, { status: 400 });
    const saved = await saveIntegrationCredentials(user.id, env, {
      kind: input.kind, name: input.name, storeId: input.storeId ?? null,
      config: input.config ?? {}, secrets: input.secrets ?? {}, id: input.id,
    });
    return json(saved);
  }
  if (input.action === 'test' && input.id) return json(await testIntegration(input.id));
  if (input.action === 'sync' && input.id) return json(await syncIntegration(user.id, input.id));
  if (input.action === 'sync_all') return json(await syncEverything(user.id, env));
  return json({ error: 'action inconnue (save | test | sync | sync_all)' }, { status: 400 });
});
