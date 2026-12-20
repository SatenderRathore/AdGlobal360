import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// `graphql` ships a CJS and an ESM build. Node (and so Nest, Apollo and the built app) uses the CJS
// one; Vite would pick the ESM one for our sources, and two copies of the library fail `instanceof`
// checks ("another realm"). Pin the same copy everywhere.
const graphqlEntry = fileURLToPath(new URL('./node_modules/graphql/index.js', import.meta.url));

// Integration / e2e tests: boot the real Nest application (and, from phase 4, a real Postgres).
export default defineConfig({
  resolve: { tsconfigPaths: true, alias: { graphql: graphqlEntry } },
  test: {
    globals: true,
    root: './',
    include: ['test/integration/**/*.e2e-spec.ts'],
    environment: 'node',
    // Each suite owns its database (a Testcontainers PostgreSQL). With TEST_DATABASE_URL they
    // share one, so they must take turns.
    fileParallelism: !process.env['TEST_DATABASE_URL'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
