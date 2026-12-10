import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { alertsView, markAlertRead } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'dashboard');
  return json(await alertsView(env));
});

export const POST = route(async (req: NextRequest) => {
  await ctx(req, 'dashboard');
  const { id } = await body<{ id?: string }>(req);
  if (!id) return json({ error: 'identifiant requis' }, { status: 400 });
  return json(await markAlertRead(id));
});
