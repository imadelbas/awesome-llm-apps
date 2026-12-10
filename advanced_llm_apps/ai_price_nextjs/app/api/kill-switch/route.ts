import type { NextRequest } from 'next/server';
import { body, ctx, json, route } from '@/app/api/_ctx';
import { setKillSwitch } from '@/lib/services';

/** Kill switch : confirmation explicite, journalisation systématique. */
export const POST = route(async (req: NextRequest) => {
  const { user, env } = await ctx(req, 'kill_switch');
  const input = await body<{ on?: boolean; reason?: string; confirm?: string }>(req);
  return json(await setKillSwitch(user.id, env, {
    on: Boolean(input.on), reason: input.reason, confirm: input.confirm,
  }));
});
