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
import { VEHICLE_READ, type VehicleReadPort } from './domain/ports/vehicle-read.port.js';
import { IngestionService } from './application/ingestion.service.js';
import { ManualIngestionService } from './application/manual-ingestion.service.js';
import { VehicleQueryService } from './application/vehicle-query.service.js';
import { createNhtsaClient } from './infrastructure/nhtsa/nhtsa-client.factory.js';
import { NhtsaClient } from './infrastructure/nhtsa/nhtsa.client.js';
import { PrismaVehicleReadRepository } from './infrastructure/persistence/prisma-vehicle-read.repository.js';
import { PrismaVehicleRepository } from './infrastructure/persistence/prisma-vehicle.repository.js';

/**
 * Vehicle data feature: the data source (phase 3), the repository (phase 4) and the ingestion
 * service (phase 5) and the read side the GraphQL API serves (phase 6). The server's ingestion
 * triggers live in `IngestionTriggersModule`; the API itself in `GraphqlApiModule`. Consumers inject the port tokens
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
      provide: ManualIngestionService,
      inject: [IngestionService],
      useFactory: (ingestion: IngestionService) => new ManualIngestionService(ingestion),
    },
    {
      provide: VEHICLE_READ,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => new PrismaVehicleReadRepository(prisma),
    },
    {
      provide: VehicleQueryService,
      inject: [VEHICLE_READ, VEHICLE_REPOSITORY, AppConfigService],
      useFactory: (
        reader: VehicleReadPort,
        repository: VehicleRepositoryPort,
        config: AppConfigService,
      ) => new VehicleQueryService(reader, repository, config),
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
  exports: [
    VEHICLE_SOURCE,
    VEHICLE_REPOSITORY,
    VEHICLE_READ,
    IngestionService,
    ManualIngestionService,
    VehicleQueryService,
  ],
})
export class VehiclesModule {}
