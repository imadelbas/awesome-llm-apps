import type { NextRequest } from 'next/server';
import { ctx, json, route } from '@/app/api/_ctx';
import { adsView } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { filters } = await ctx(req, 'ads');
  return json(await adsView(filters));
});
