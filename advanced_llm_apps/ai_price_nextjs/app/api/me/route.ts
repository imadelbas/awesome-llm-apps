import type { NextRequest } from 'next/server';
import { json, route, me } from '@/app/api/_ctx';
import { PERMISSIONS } from '@/lib/rbac';
import { metaView } from '@/lib/services';

export const GET = route(async (req: NextRequest) => {
  const user = await me(req);
  const meta = await metaView(user.env);
  return json({
    user,
    permissions: PERMISSIONS[user.role] ?? [],
    meta: {
      env: meta.env, killSwitch: meta.killSwitch, stores: meta.stores, brands: meta.brands,
      channels: meta.channels, platforms: meta.platforms, periods: meta.periods, team: meta.users,
    },
  });
});
