import { type DynamicModule, Module } from '@nestjs/common';
import { AppConfigService } from './app-config.service.js';
import type { AppConfig } from './config.schema.js';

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
