import type { NextRequest } from 'next/server';
import { ctx, json, route } from '@/app/api/_ctx';
import { reportsView } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'reports');
  return json(await reportsView(env));
});
