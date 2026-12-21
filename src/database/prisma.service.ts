import type { OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import type { AppConfig } from '../config/index.js';
import { PrismaClient } from '../generated/prisma/client.js';

export const CONNECT_TIMEOUT_MS = 5_000;
export const IDLE_TIMEOUT_MS = 30_000;

export interface PoolErrorLogger {
  warn(details: Record<string, unknown>, message: string): void;
}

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
