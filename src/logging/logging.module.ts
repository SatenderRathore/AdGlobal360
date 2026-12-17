import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { readAppVersion, SERVICE_NAME } from '../app-info.js';
import { AppConfigService } from '../config/index.js';
import { LifecycleLogger } from './lifecycle-logger.js';
import { buildLoggerParams } from './logger-options.js';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) =>
        buildLoggerParams(config.all, { service: SERVICE_NAME, version: readAppVersion() }),
    }),
  ],
  providers: [LifecycleLogger],
  exports: [LifecycleLogger],
})
export class LoggingModule {}
