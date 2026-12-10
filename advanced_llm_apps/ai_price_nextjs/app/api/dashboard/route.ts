import type { NextRequest } from 'next/server';
import { ctx, json, route, url } from '@/app/api/_ctx';
import { dashboard } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { filters } = await ctx(req, 'dashboard');
  return json(await dashboard(filters, url(req).searchParams.get('metric') ?? 'revenueNet'));
});
