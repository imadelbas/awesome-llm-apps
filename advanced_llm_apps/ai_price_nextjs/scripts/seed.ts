/** Remplit la base de démonstration. `npm run db:seed` (ajouter --force pour réinitialiser). */
import { getDb, migrate } from '../lib/db.ts';
import { seedDemo } from '../lib/seed.ts';

const db = await getDb();
await migrate(db);
const result = await seedDemo(process.argv.includes('--force'));
console.log(`[seed] ${result.seeded ? 'jeu de démonstration créé' : 'base déjà peuplée (utiliser --force)'} — moteur ${db.engine}`);
await db.close();
