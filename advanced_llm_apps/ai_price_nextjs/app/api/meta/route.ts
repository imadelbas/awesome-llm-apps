import type { NextRequest } from 'next/server';
import { json, route, envOf } from '@/app/api/_ctx';
import { metaView } from '@/lib/services';
import { requireUser } from '@/lib/session';

export const GET = route(async (req: NextRequest) => {
  await requireUser(req);
  return json(await metaView(envOf(req)));
});
