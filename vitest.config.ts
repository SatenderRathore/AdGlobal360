import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const graphqlEntry = fileURLToPath(new URL('./node_modules/graphql/index.js', import.meta.url));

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
        'src/vehicles/domain/**': { lines: 100, branches: 100, functions: 100, statements: 100 },
        'src/config/**': { lines: 95, branches: 90, functions: 100, statements: 95 },
        'src/vehicles/application/**': {
          lines: 100,
          branches: 100,
          functions: 100,
          statements: 100,
        },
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
