import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { createMission, missionsView } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'missions');
  return json(await missionsView(env));
});

export const POST = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'missions');
  const input = await body<{ title?: string; objective?: string; agents?: string[]; priority?: string; tokenBudget?: number; dueAt?: string | null }>(req);
  if (!input.title || !input.objective) return json({ error: 'titre et objectif requis' }, { status: 400 });
  return json(await createMission(user.id, env, {
    title: input.title, objective: input.objective, agents: input.agents,
    priority: input.priority, tokenBudget: input.tokenBudget, dueAt: input.dueAt ?? null,
  }));
});
