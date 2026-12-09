import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Each integration test boots its own in-memory Postgres (PGlite); give it time on slow machines.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
