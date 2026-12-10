import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { askAnalyst } from '@/lib/services';

/** L'assistant ne produit que des chiffres issus de requêtes SQL réelles. */
export const POST = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'dashboard');
  const input = await body<{ question?: string; mode?: 'rules' | 'llm' }>(req);
  if (!input.question?.trim()) return json({ error: 'question vide' }, { status: 400 });
  return json(await askAnalyst(user.id, env, input.question, input.mode ?? 'rules'));
});
