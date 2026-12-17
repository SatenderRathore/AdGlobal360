import { type DynamicModule, Module } from '@nestjs/common';
import { AppConfigService } from './app-config.service.js';
import type { AppConfig } from './config.schema.js';

/**
 * Provides the already-validated configuration to the whole container.
 *
 * Configuration is loaded and validated in `main.ts` *before* Nest starts, so an invalid
 * environment fails with one structured log line and exit code 1, and tests can pass a
 * config object directly without touching `process.env`.
 */
@Module({})
export class AppConfigModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppConfigModule,
      global: true,
      providers: [{ provide: AppConfigService, useValue: new AppConfigService(config) }],
      exports: [AppConfigService],
    };
  }
}
