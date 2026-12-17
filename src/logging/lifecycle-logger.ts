import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

/** Emits the `app.startup` and `app.shutdown` events (see docs/logging.md). */
@Injectable()
export class LifecycleLogger implements OnApplicationShutdown {
  constructor(@InjectPinoLogger(LifecycleLogger.name) private readonly logger: PinoLogger) {}

  started(details: Readonly<Record<string, unknown>>): void {
    this.logger.info({ event: 'app.startup', ...details }, 'Application started');
  }

  onApplicationShutdown(signal?: string): void {
    this.logger.info(
      {
        event: 'app.shutdown',
        signal: signal ?? null,
        uptimeSeconds: Math.round(process.uptime()),
      },
      'Application shut down',
    );
  }
}
