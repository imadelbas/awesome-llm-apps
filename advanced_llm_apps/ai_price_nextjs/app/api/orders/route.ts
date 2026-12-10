import type { NextRequest } from 'next/server';
import { ctx, json, route, url } from '@/app/api/_ctx';
import { ordersView } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { env, filters } = await ctx(req, 'operations');
  return json(await ordersView(env, Number(url(req).searchParams.get('limit') ?? 100), filters.stores));
});
