import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma 7 no longer reads .env itself. Load it for local convenience only: loadEnvFile never
// overrides variables that are already set, so real environment values (CI, Docker, tests) win.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Optional here so `prisma generate` works without a database (CI, Docker build stage);
  // `migrate` commands fail clearly when it is missing.
  datasource: { url: process.env.DATABASE_URL },
});
