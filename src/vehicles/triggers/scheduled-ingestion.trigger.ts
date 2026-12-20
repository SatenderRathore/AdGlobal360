import type { OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import type { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AppError } from '../../common/errors/index.js';
import type { AppConfigService } from '../../config/index.js';
import type { IngestionLogger, IngestionService } from '../application/ingestion.service.js';

export const INGESTION_CRON_JOB = 'ingestion';

/**
 * Runs ingestion on `INGESTION_CRON` when `FEATURE_SCHEDULED_INGESTION` is on. A tick while a
 * run is still going (here or in another replica) is skipped by the ingestion lock.
 */
export class ScheduledIngestionTrigger implements OnApplicationBootstrap, OnApplicationShutdown {
  private job: CronJob | undefined;

  constructor(
    private readonly ingestion: IngestionService,
    private readonly registry: SchedulerRegistry,
    private readonly config: Pick<AppConfigService, 'features' | 'ingestion'>,
    private readonly logger: IngestionLogger,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.features.scheduledIngestion) return;
    const { cron } = this.config.ingestion;
    this.job = CronJob.from({ cronTime: cron, onTick: () => void this.tick(), start: true });
    this.registry.addCronJob(INGESTION_CRON_JOB, this.job);
    this.logger.info(
      { event: 'ingestion.scheduled', cron, next: this.job.nextDate().toISO() },
      'Scheduled ingestion enabled',
    );
  }

  onApplicationShutdown(): void {
    void this.job?.stop();
  }

  /** One scheduled run. Never rejects: a failed tick must not crash the process. */
  async tick(): Promise<void> {
    try {
      await this.ingestion.run('SCHEDULE');
    } catch (error) {
      this.logger.error(
        {
          event: 'ingestion.schedule_failed',
          err: error instanceof AppError ? error.toLog() : error,
        },
        'Scheduled ingestion could not run',
      );
    }
  }
}
