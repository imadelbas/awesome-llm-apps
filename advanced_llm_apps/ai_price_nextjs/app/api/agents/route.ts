import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { agentsView, createAgent } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'agents');
  return json(await agentsView(env));
});

export const POST = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'agents');
  const input = await body<{ name?: string; role?: string; layer?: string; systemPrompt?: string; model?: string; tools?: string[] }>(req);
  if (!input.name || !input.role) return json({ error: 'nom et rôle requis' }, { status: 400 });
  return json(await createAgent(user.id, env, {
    name: input.name, role: input.role, layer: input.layer,
    systemPrompt: input.systemPrompt ?? 'Tu es un agent AiPrice.', model: input.model, tools: input.tools,
  }));
});
