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
  const app = await NestFactory.createApplicationContext(AppModule.forCli(config), {
    bufferLogs: true,
    abortOnError: false,
  });
  app.useLogger(app.get(Logger));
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
