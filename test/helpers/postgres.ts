import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PostgreSqlContainer } from '@testcontainers/postgresql';

const execFileAsync = promisify(execFile);

/** Same image as docker-compose.yml, so tests run against the version we ship with. */
export const POSTGRES_IMAGE = 'postgres:17-alpine';

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PRISMA_CLI = fileURLToPath(new URL('../../node_modules/.bin/prisma', import.meta.url));

export interface TestDatabase {
  readonly url: string;
  stop(): Promise<void>;
}

/** Runs the Prisma CLI against `databaseUrl`, from the project root (where prisma.config.ts is). */
export function prismaCli(databaseUrl: string, ...args: string[]) {
  return execFileAsync(PRISMA_CLI, args, {
    cwd: PROJECT_ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });
}

/**
 * Starts a throwaway PostgreSQL in Docker (Testcontainers) and applies the real migrations with
 * `prisma migrate deploy`, exactly as the container entrypoint will in production.
 */
export async function startMigratedPostgres(): Promise<TestDatabase> {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  const url = container.getConnectionUri();
  await prismaCli(url, 'migrate', 'deploy');
  return {
    url,
    stop: async () => {
      await container.stop();
    },
  };
}
