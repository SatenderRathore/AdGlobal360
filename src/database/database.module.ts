import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AppConfigService } from '../config/index.js';
import { PrismaService } from './prisma.service.js';

/** One Prisma client (and connection pool) for the whole application. */
@Module({
  providers: [
    {
      provide: PrismaService,
      inject: [AppConfigService, PinoLogger],
      useFactory: (config: AppConfigService, logger: PinoLogger) => {
        logger.setContext(PrismaService.name);
        return new PrismaService(config.database, logger);
      },
    },
  ],
  exports: [PrismaService],
})
export class DatabaseModule {}
