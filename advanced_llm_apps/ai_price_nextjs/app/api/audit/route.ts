import type { NextRequest } from 'next/server';
import { ctx, json, route, url } from '@/app/api/_ctx';
import { listAudit } from '@/lib/audit';

export const GET = route(async (req: NextRequest) => {
  const { env } = await ctx(req, 'team');
  return json({ entries: await listAudit(env, Number(url(req).searchParams.get('limit') ?? 200)) });
});
