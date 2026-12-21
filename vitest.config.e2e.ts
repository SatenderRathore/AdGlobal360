import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const graphqlEntry = fileURLToPath(new URL('./node_modules/graphql/index.js', import.meta.url));

export default defineConfig({
  resolve: { tsconfigPaths: true, alias: { graphql: graphqlEntry } },
  test: {
    globals: true,
    root: './',
    include: ['test/integration/**/*.e2e-spec.ts'],
    environment: 'node',
    fileParallelism: !process.env['TEST_DATABASE_URL'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
