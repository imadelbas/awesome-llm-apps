/**
 * État applicatif persistant (table `settings`, jsonb).
 * Le kill switch et le mode simulation sont des **états serveur** : le frontend
 * les affiche, il ne les décide jamais.
 */
import { getDb } from './db';

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const db = await getDb();
  const row = await db.one<{ value: T }>(`SELECT value FROM settings WHERE key = $1`, [key]);
  return row?.value ?? fallback;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)],
  );
}

export const killSwitchOn = () => getSetting<boolean>('kill_switch', false);

/** Toute exécution (agent, mission, workflow) passe par ce garde-fou. */
export async function assertNotKilled(): Promise<void> {
  if (await killSwitchOn()) {
    throw Object.assign(new Error('Kill switch actif : toute exécution est refusée'), { status: 423 });
  }
}
