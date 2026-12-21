import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';

const execFileAsync = promisify(execFile);

export const POSTGRES_IMAGE = 'postgres:17-alpine';

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PRISMA_CLI = fileURLToPath(new URL('../../node_modules/.bin/prisma', import.meta.url));

export interface TestDatabase {
  readonly url: string;
  stop(): Promise<void>;
}

export function prismaCli(databaseUrl: string, ...args: string[]) {
  return execFileAsync(PRISMA_CLI, args, {
    cwd: PROJECT_ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });
}

export const ALL_TABLES = 'make_vehicle_types, makes, vehicle_types, ingestion_runs';

export const EXTERNAL_TEST_DATABASE_URL = process.env['TEST_DATABASE_URL'] || undefined;

export async function truncateAll(databaseUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(`TRUNCATE ${ALL_TABLES}`);
  } finally {
    await client.end();
  }
}

export async function startMigratedPostgres(): Promise<TestDatabase> {
  if (EXTERNAL_TEST_DATABASE_URL !== undefined) {
    const url = EXTERNAL_TEST_DATABASE_URL;
    await prismaCli(url, 'migrate', 'deploy');
    await truncateAll(url);
    return { url, stop: () => Promise.resolve() };
  }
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
