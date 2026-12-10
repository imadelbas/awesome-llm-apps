import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { missionAction, missionEvents } from '@/lib/services';

export const GET = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  await ctx(req, 'missions');
  const { id } = await params;
  return json({ events: await missionEvents(id) });
});

export const POST = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const { user, env } = await ctx(req, 'missions');
  const { action } = await body<{ action?: string }>(req);
  if (!action) return json({ error: 'action requise' }, { status: 400 });
  return json(await missionAction(user.id, env, id, action));
});
