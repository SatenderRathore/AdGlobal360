import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { readAppVersion, SERVICE_NAME } from '../app-info.js';
import { AppConfigService } from '../config/index.js';
import { DatabaseModule } from '../database/database.module.js';
import { PrismaService } from '../database/prisma.service.js';
import {
  VEHICLE_REPOSITORY,
  type VehicleRepositoryPort,
} from './domain/ports/vehicle-repository.port.js';
import { VEHICLE_SOURCE, type VehicleSourcePort } from './domain/ports/vehicle-source.port.js';
import { IngestionService } from './application/ingestion.service.js';
import { createNhtsaClient } from './infrastructure/nhtsa/nhtsa-client.factory.js';
import { NhtsaClient } from './infrastructure/nhtsa/nhtsa.client.js';
import { PrismaVehicleRepository } from './infrastructure/persistence/prisma-vehicle.repository.js';

/**
 * Vehicle data feature: the data source (phase 3), the repository (phase 4) and the ingestion
 * service (phase 5). The server's ingestion triggers live in `IngestionTriggersModule`; the
 * GraphQL read side (phase 6) will join here. Consumers inject the port tokens
 * (`VEHICLE_SOURCE`, `VEHICLE_REPOSITORY`), never the adapters.
 */
@Module({
  imports: [DatabaseModule],
  providers: [
    {
      provide: IngestionService,
      inject: [VEHICLE_SOURCE, VEHICLE_REPOSITORY, AppConfigService, PinoLogger],
      useFactory: (
        source: VehicleSourcePort,
        repository: VehicleRepositoryPort,
        config: AppConfigService,
        logger: PinoLogger,
      ) => {
        logger.setContext(IngestionService.name);
        return new IngestionService(source, repository, config, logger);
      },
    },
    {
      provide: VEHICLE_REPOSITORY,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => new PrismaVehicleRepository(prisma),
    },
    {
      provide: VEHICLE_SOURCE,
      inject: [AppConfigService, PinoLogger],
      // PinoLogger is transient: this instance belongs to the client, so setContext is safe.
      useFactory: (config: AppConfigService, logger: PinoLogger) => {
        logger.setContext(NhtsaClient.name);
        return createNhtsaClient(
          config.all,
          { service: SERVICE_NAME, version: readAppVersion() },
          { logger },
        );
      },
    },
  ],
  exports: [VEHICLE_SOURCE, VEHICLE_REPOSITORY, IngestionService],
})
export class VehiclesModule {}
