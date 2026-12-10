import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { deleteAgent, runAgent, setAgentStatus } from '@/lib/services';

export const POST = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const { user, env } = await ctx(req, 'agents');
  const payload = await body<{ action?: string; status?: string; missionId?: string }>(req);
  if (payload.action === 'run') return json(await runAgent(user.id, env, id, payload.missionId));
  if (payload.status === 'active' || payload.status === 'paused') {
    return json(await setAgentStatus(user.id, env, id, payload.status));
  }
  return json({ error: 'action attendue : run | status' }, { status: 400 });
});

export const DELETE = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const { user, env } = await ctx(req, 'agents');
  return json(await deleteAgent(user.id, env, id));
});
