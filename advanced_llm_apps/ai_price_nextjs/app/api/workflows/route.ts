import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { runWorkflow, setWorkflowStatus, workflowsView } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'workflows');
  return json(await workflowsView(env));
});

export const POST = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'workflows');
  const input = await body<{ id?: string; action?: 'run' | 'status'; status?: string; simulate?: boolean }>(req);
  if (!input.id) return json({ error: 'identifiant de workflow requis' }, { status: 400 });
  if (input.action === 'status' && input.status) {
    return json(await setWorkflowStatus(user.id, env, input.id, input.status));
  }
  return json(await runWorkflow(user.id, env, input.id, { simulate: Boolean(input.simulate) }));
});
