import { json, route } from '@/app/api/_ctx';
import { logout } from '@/lib/auth';
import { clearCookieHeader } from '@/lib/session';

export const POST = route(async () => {
  await logout();
  return json({ ok: true }, { headers: { 'Set-Cookie': clearCookieHeader() } });
});
