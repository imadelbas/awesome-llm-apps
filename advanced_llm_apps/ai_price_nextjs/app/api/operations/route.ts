import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { createTask, operationsView, updateTask } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'operations');
  return json(await operationsView(env));
});

export const POST = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'operations');
  const input = await body<{ kind?: string; title?: string; priority?: string; assignee?: string; id?: string; status?: string }>(req);
  if (input.kind === 'task.status' && input.id && input.status) {
    return json(await updateTask(env, input.id, input.status));
  }
  if (!input.title) return json({ error: 'titre requis' }, { status: 400 });
  return json(await createTask(user.id, env, { title: input.title, priority: input.priority, assignee: input.assignee }));
});
