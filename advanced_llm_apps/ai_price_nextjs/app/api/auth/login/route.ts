import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { json, route, body } from '@/app/api/_ctx';
import { login } from '@/lib/auth';
import { cookieHeader } from '@/lib/session';
import { migrate } from '@/lib/db';
import { seedDemo } from '@/lib/seed';

/** Connexion : vérifie le mot de passe (scrypt) et pose un cookie httpOnly. */
export const POST = route(async (req: NextRequest) => {
  const { email, password, env } = await body<{ email?: string; password?: string; env?: 'prod' | 'sim' }>(req);
  if (!email || !password) return json({ error: 'e-mail et mot de passe requis' }, { status: 400 });
  await migrate();
  // Première exécution : la base est vide, on sème le jeu de démonstration.
  await seedDemo(false);
  const target = env === 'sim' ? 'sim' : 'prod';
  const sessionId = await login(email, password, target);
  // Deux cookies : la session (httpOnly) et l'environnement courant.
  const headers = new Headers();
  headers.append('Set-Cookie', cookieHeader(sessionId));
  headers.append('Set-Cookie', `aiprice_env=${target}; Path=/; SameSite=Lax; Max-Age=2592000`);
  return NextResponse.json({ ok: true, env: target }, { headers });
});
