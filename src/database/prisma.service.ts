import type { OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import type { AppConfig } from '../config/index.js';
import { PrismaClient } from '../generated/prisma/client.js';

/** Give up on a new connection after this long, so a down database fails fast (and `/ready`
 *  reports it) instead of piling up connection attempts. */
export const CONNECT_TIMEOUT_MS = 5_000;
/** Close idle connections after this long. */
export const IDLE_TIMEOUT_MS = 30_000;

export interface PoolErrorLogger {
  warn(details: Record<string, unknown>, message: string): void;
}

/**
 * The Prisma client over a `pg` connection pool (Prisma 7 driver adapter).
 *
 * It doesn't connect eagerly: the pool opens connections on first use and re-opens them after a
 * database restart. A database outage therefore never stops the process from booting or keeps it
 * from shutting down; `/ready` reports it, and the orchestrator stops routing traffic meanwhile.
 */
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(database: AppConfig['database'], logger?: PoolErrorLogger) {
    super({
      adapter: new PrismaPg(
        {
          connectionString: database.url,
          max: database.poolSize,
          connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
          idleTimeoutMillis: IDLE_TIMEOUT_MS,
        },
        {
          // An idle connection broke (for example, the database restarted). The pool replaces it.
          onPoolError: (error) => {
            logger?.warn({ event: 'db.pool_error', err: error }, 'Idle database connection failed');
          },
        },
      ),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
