import type { NextRequest } from 'next/server';
import { ctx, json, route } from '@/app/api/_ctx';
import { storesView } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { filters } = await ctx(req, 'dashboard');
  return json(await storesView(filters));
});
