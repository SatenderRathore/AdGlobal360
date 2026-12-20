import { type DynamicModule, Module } from '@nestjs/common';
import { type AppConfig, AppConfigModule } from './config/index.js';
import { HealthModule } from './health/health.module.js';
import { LoggingModule } from './logging/logging.module.js';
import { IngestionTriggersModule } from './vehicles/ingestion-triggers.module.js';
import { GraphqlApiModule } from './vehicles/presentation/graphql/graphql-api.module.js';
import { VehiclesModule } from './vehicles/vehicles.module.js';

@Module({})
export class AppModule {
  /** The root module takes validated configuration, so tests can boot it with any config object. */
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AppConfigModule.forRoot(config),
        LoggingModule,
        HealthModule,
        VehiclesModule,
        GraphqlApiModule,
        IngestionTriggersModule,
      ],
    };
  }

  /** The `npm run ingest` context: no health endpoints, no startup or cron triggers. */
  static forCli(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [AppConfigModule.forRoot(config), LoggingModule, VehiclesModule],
    };
  }
}
