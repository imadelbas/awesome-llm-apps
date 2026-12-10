import type { NextRequest } from 'next/server';
import { ctx, json, route } from '@/app/api/_ctx';
import { biInsights } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { filters } = await ctx(req, 'bi');
  return json(await biInsights(filters));
});
