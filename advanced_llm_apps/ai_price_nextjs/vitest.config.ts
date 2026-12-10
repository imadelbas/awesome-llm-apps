import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 120000,
    hookTimeout: 120000,
    fileParallelism: false,
    // Ordre déterministe : analytique (qui sème la démo) avant sync (qui écrit des données connecteur)
    sequence: { shuffle: false },
    env: { AIPRICE_DATA_DIR: '.data/test' },
    globalSetup: ['tests/global-setup.ts'],
  },
  resolve: { alias: { '@': path.resolve(import.meta.dirname, '.') } },
});
