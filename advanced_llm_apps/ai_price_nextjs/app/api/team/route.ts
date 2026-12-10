import type { NextRequest } from 'next/server';
import { ctx, json, route } from '@/app/api/_ctx';
import { teamView } from '@/lib/services';
import { PERMISSIONS } from '@/lib/rbac';

export const GET = route(async (req: NextRequest) => {
  await ctx(req, 'team');
  return json({ users: await teamView(), roles: PERMISSIONS });
});
