import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { readAppVersion, SERVICE_NAME } from '../app-info.js';
import { AppConfigService } from '../config/index.js';
import { VEHICLE_SOURCE } from './domain/ports/vehicle-source.port.js';
import { createNhtsaClient } from './infrastructure/nhtsa/nhtsa-client.factory.js';
import { NhtsaClient } from './infrastructure/nhtsa/nhtsa.client.js';

/**
 * Vehicle data feature. Phase 3 provides the data source; ingestion (phase 5) and the GraphQL
 * read side (phase 6) join it here. Consumers inject `VEHICLE_SOURCE`, never `NhtsaClient`.
 */
@Module({
  providers: [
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
  exports: [VEHICLE_SOURCE],
})
export class VehiclesModule {}
