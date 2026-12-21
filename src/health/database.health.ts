import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { toPersistenceError } from '../database/persistence-errors.js';
import { PrismaService } from '../database/prisma.service.js';

export const DATABASE_PING_TIMEOUT_MS = 1_500;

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
