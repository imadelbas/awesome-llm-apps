import type { NextRequest } from 'next/server';
import { ctx, json, route, url } from '@/app/api/_ctx';
import { analyticsView } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const { filters } = await ctx(req, 'analytics');
  const dim = url(req).searchParams.get('dim');
  const allowed = ['store', 'brand', 'channel', 'product'] as const;
  if (!dim || !(allowed as readonly string[]).includes(dim)) return json({ error: 'dimension inconnue' }, { status: 400 });
  return json(await analyticsView(filters, dim as (typeof allowed)[number]));
});
