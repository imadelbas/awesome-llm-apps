/**
 * Remet la base de test à zéro avant chaque exécution : les tests partagent un
 * seul moteur PGlite (fileParallelism: false) et doivent partir d'un état propre.
 */
import { rmSync } from 'node:fs';
import path from 'node:path';

export default function setup() {
  rmSync(path.resolve(process.cwd(), '.data/test'), { recursive: true, force: true });
}
