import { defineConfig } from 'vitest/config';

// Integration / e2e tests: boot the real Nest application (and, from phase 4, a real Postgres).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/integration/**/*.e2e-spec.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
