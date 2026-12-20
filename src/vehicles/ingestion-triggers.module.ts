import { Module } from '@nestjs/common';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { PinoLogger } from 'nestjs-pino';
import { AppConfigService } from '../config/index.js';
import { IngestionService } from './application/ingestion.service.js';
import {
  VEHICLE_REPOSITORY,
  type VehicleRepositoryPort,
} from './domain/ports/vehicle-repository.port.js';
import { ScheduledIngestionTrigger } from './triggers/scheduled-ingestion.trigger.js';
import { StartupIngestionTrigger } from './triggers/startup-ingestion.trigger.js';
import { VehiclesModule } from './vehicles.module.js';

/**
 * The long-running server's ingestion triggers (startup check and cron). Kept apart from
 * `VehiclesModule` so the CLI, which runs one ingestion itself, doesn't also start them.
 */
@Module({
  imports: [ScheduleModule.forRoot(), VehiclesModule],
  providers: [
    {
      provide: StartupIngestionTrigger,
      inject: [IngestionService, VEHICLE_REPOSITORY, AppConfigService, PinoLogger],
      useFactory: (
        ingestion: IngestionService,
        repository: VehicleRepositoryPort,
        config: AppConfigService,
        logger: PinoLogger,
      ) => {
        logger.setContext(StartupIngestionTrigger.name);
        return new StartupIngestionTrigger(ingestion, repository, config, logger);
      },
    },
    {
      provide: ScheduledIngestionTrigger,
      inject: [IngestionService, SchedulerRegistry, AppConfigService, PinoLogger],
      useFactory: (
        ingestion: IngestionService,
        registry: SchedulerRegistry,
        config: AppConfigService,
        logger: PinoLogger,
      ) => {
        logger.setContext(ScheduledIngestionTrigger.name);
        return new ScheduledIngestionTrigger(ingestion, registry, config, logger);
      },
    },
  ],
})
export class IngestionTriggersModule {}
