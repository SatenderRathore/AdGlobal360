import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { pino } from 'pino';
import { AppModule } from './app.module.js';
import { readAppVersion, SERVICE_NAME } from './app-info.js';
import { AppError, ConfigValidationError } from './common/errors/index.js';
import { type AppConfig, loadConfigFromEnvironment } from './config/index.js';
import { LifecycleLogger } from './logging/lifecycle-logger.js';
import { basePinoOptions } from './logging/logger-options.js';

const version = readAppVersion();

// Structured logger for everything that happens outside the Nest container: invalid config,
// boot failures, crashes and forced shutdowns. Same JSON shape as the application logger.
let processLogger = pino(basePinoOptions({ service: SERVICE_NAME, version }, 'info'));

function exitWithFatal(event: string, error: unknown, message: string): never {
  processLogger.fatal({ event, err: error instanceof AppError ? error.toLog() : error }, message);
  process.exit(1);
}

process.on('unhandledRejection', (reason) =>
  exitWithFatal('unexpected.exception', reason, 'Unhandled promise rejection'),
);
process.on('uncaughtException', (error) =>
  exitWithFatal('unexpected.exception', error, 'Uncaught exception'),
);

/** Fail fast: validate configuration before building the container. */
function loadConfigOrExit(): AppConfig {
  try {
    return loadConfigFromEnvironment();
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      processLogger.fatal(
        { event: 'config.invalid', issues: error.issues },
        'Invalid configuration, refusing to start',
      );
      process.exit(1);
    }
    throw error;
  }
}

/** Nest closes the server and runs shutdown hooks on SIGTERM/SIGINT; never let that hang forever. */
function armShutdownTimeout(timeoutMs: number): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      setTimeout(
        () =>
          exitWithFatal(
            'app.shutdown_timeout',
            new Error(`Graceful shutdown exceeded ${timeoutMs} ms`),
            'Forcing exit',
          ),
        timeoutMs,
      ).unref();
    });
  }
}

async function bootstrap(config: AppConfig): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    bufferLogs: true,
    abortOnError: false,
  });
  app.useLogger(app.get(Logger));
  app.disable('x-powered-by');
  app.enableShutdownHooks();
  armShutdownTimeout(config.shutdown.timeoutMs);

  await app.listen(config.http.port);
  app.get(LifecycleLogger).started({
    port: config.http.port,
    nodeVersion: process.version,
    logLevel: config.log.level,
    features: config.features,
  });
}

const config = loadConfigOrExit();
processLogger = processLogger.child({ env: config.env });
try {
  await bootstrap(config);
} catch (error) {
  exitWithFatal('app.startup_failed', error, 'Application failed to start');
}
