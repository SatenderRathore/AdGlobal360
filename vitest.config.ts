import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// `graphql` ships a CJS and an ESM build. Node (and so Nest, Apollo and the built app) uses the CJS
// one; Vite would pick the ESM one for our sources, and two copies of the library fail `instanceof`
// checks ("another realm"). Pin the same copy everywhere.
const graphqlEntry = fileURLToPath(new URL('./node_modules/graphql/index.js', import.meta.url));

// Unit tests: fast, no network, no database. External calls are mocked through ports.
export default defineConfig({
  resolve: { tsconfigPaths: true, alias: { graphql: graphqlEntry } },
  test: {
    globals: true,
    root: './',
    include: ['test/unit/**/*.spec.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/main.ts', 'src/cli/ingest.ts', 'src/**/*.module.ts', 'src/generated/**'],
      reporter: ['text', 'html', 'lcov', 'json-summary'],
      reportsDirectory: './coverage',
      thresholds: {
        // The brief requires "all data transformation logic" to be covered: enforce it.
        'src/vehicles/domain/**': { lines: 100, branches: 100, functions: 100, statements: 100 },
        'src/config/**': { lines: 95, branches: 90, functions: 100, statements: 95 },
        // Retry, timeout and concurrency decide whether 12.5k calls behave: every branch is tested.
        'src/vehicles/application/**': {
          lines: 100,
          branches: 100,
          functions: 100,
          statements: 100,
        },
        // What clients see of an error, and the cap on query cost: both are security boundaries.
        'src/common/graphql/**': { lines: 100, branches: 100, functions: 100, statements: 100 },
        'src/database/persistence-errors.ts': {
          lines: 100,
          branches: 100,
          functions: 100,
          statements: 100,
        },
        'src/vehicles/infrastructure/persistence/prisma-vehicle-read.repository.ts': {
          lines: 100,
          branches: 100,
          functions: 100,
          statements: 100,
        },
        'src/vehicles/infrastructure/{http,nhtsa}/**': {
          lines: 100,
          branches: 100,
          functions: 100,
          statements: 100,
        },
      },
    },
  },
});
