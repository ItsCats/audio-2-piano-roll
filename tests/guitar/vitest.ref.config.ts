import { defineConfig } from 'vitest/config';

// Writes the Python reference for the guitar parity test (tests/guitar/makeRef.run.ts); not part of `npm test`.
export default defineConfig({
  test: { include: ['tests/guitar/makeRef.run.ts'], environment: 'node', pool: 'forks', testTimeout: 30 * 60 * 1000 },
});
