import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { toPersistenceError } from '../database/persistence-errors.js';
import { PrismaService } from '../database/prisma.service.js';

/** How long the readiness probe waits for `SELECT 1`. Kept under typical probe timeouts. */
export const DATABASE_PING_TIMEOUT_MS = 1_500;

/**
 * Readiness check for PostgreSQL. Unlike terminus' built-in Prisma indicator, it never puts the
 * driver's error text (host, port, Prisma internals) in the public probe response: callers see
 * `status: "down"`, and the classified error goes to the logs.
 */
@Injectable()
export class DatabaseHealthIndicator {
  constructor(
    private readonly indicators: HealthIndicatorService,
    private readonly prisma: PrismaService,
    @InjectPinoLogger(DatabaseHealthIndicator.name) private readonly logger: PinoLogger,
  ) {}

  check(key = 'database') {
    return this.indicators
      .check(key)
      .attempt(() => this.prisma.$queryRaw`SELECT 1`)
      .withFailureData((error) => {
        this.logger.warn(
          {
            event: 'health.database_down',
            err: toPersistenceError(error, 'readinessPing').toLog(),
          },
          'Readiness check failed: database unavailable',
        );
        return { message: 'Database unavailable' };
      })
      .withTimeout(DATABASE_PING_TIMEOUT_MS);
  }
}
