/** Applique le schéma PostgreSQL (idempotent). `npm run db:migrate` */
import { getDb, migrate } from '../lib/db.ts';

const db = await getDb();
await migrate(db);
console.log(`[migrate] schéma appliqué (${db.engine})`);
await db.close();
