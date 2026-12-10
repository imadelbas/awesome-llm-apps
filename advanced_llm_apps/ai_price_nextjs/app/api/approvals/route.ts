import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { approvalsView, decideApproval } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'approvals');
  return json(await approvalsView(env));
});

export const POST = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'approvals');
  const input = await body<{ id?: string; decision?: 'approve' | 'reject' | 'changes'; note?: string }>(req);
  if (!input.id || !input.decision) return json({ error: 'identifiant et décision requis' }, { status: 400 });
  return json(await decideApproval(user.id, env, input.id, input.decision, input.note ?? ''));
});
