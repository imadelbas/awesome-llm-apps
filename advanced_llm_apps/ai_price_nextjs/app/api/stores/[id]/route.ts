import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { updateStore } from '@/lib/services';

export const POST = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const { user, env } = await ctx(req, 'store_admin');
  return json(await updateStore(user.id, env, id, await body(req)));
});
