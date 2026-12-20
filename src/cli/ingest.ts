import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { pino } from 'pino';
import { AppModule } from '../app.module.js';
import { readAppVersion, SERVICE_NAME } from '../app-info.js';
import { ConfigValidationError } from '../common/errors/index.js';
import { loadConfigFromEnvironment } from '../config/index.js';
import { basePinoOptions } from '../logging/logger-options.js';
import { IngestionService } from '../vehicles/application/ingestion.service.js';
import { exitCodeFor } from './exit-code.js';

/**
 * `npm run ingest`: one ingestion in a standalone Nest context (no HTTP server), then exit.
 * Suits a Kubernetes CronJob. Exit codes: 0 committed (SUCCEEDED or PARTIAL), 1 failed,
 * 2 skipped because another run holds the lock.
 */
const bootLogger = pino(
  basePinoOptions({ service: SERVICE_NAME, version: readAppVersion() }, 'info'),
);

let config;
try {
  config = loadConfigFromEnvironment();
} catch (error) {
  if (error instanceof ConfigValidationError) {
    bootLogger.fatal({ event: 'config.invalid', issues: error.issues }, 'Invalid configuration');
    process.exit(1);
  }
  throw error;
}

let exitCode = 1;
try {
  // The CLI is the trigger, so the server's startup and cron triggers are not loaded.
  const app = await NestFactory.createApplicationContext(AppModule.forCli(config), {
    bufferLogs: true,
    abortOnError: false,
  });
  app.useLogger(app.get(Logger));
  // SIGINT/SIGTERM abort the run (it records FAILED) and wait for that before exiting.
  app.enableShutdownHooks();
  try {
    exitCode = exitCodeFor(await app.get(IngestionService).run('CLI'));
  } finally {
    await app.close();
  }
} catch (error) {
  bootLogger.fatal({ event: 'ingestion.cli_failed', err: error }, 'Ingestion could not run');
}
process.exit(exitCode);
