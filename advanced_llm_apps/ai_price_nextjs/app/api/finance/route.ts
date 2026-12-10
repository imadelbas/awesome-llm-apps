import type { NextRequest } from 'next/server';
import { ctx, json, route } from '@/app/api/_ctx';
import { financeView } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { filters } = await ctx(req, 'finance');
  return json(await financeView(filters));
});
