import type { OnApplicationBootstrap } from '@nestjs/common';
import { AppError } from '../../common/errors/index.js';
import type { AppConfigService } from '../../config/index.js';
import type { IngestionLogger, IngestionService } from '../application/ingestion.service.js';
import type { VehicleRepositoryPort } from '../domain/ports/vehicle-repository.port.js';

const MS_PER_HOUR = 3_600_000;

/**
 * Ingests on boot when the stored snapshot is missing or older than
 * `INGESTION_STALE_AFTER_HOURS`. Non-blocking: the API starts serving immediately, and nothing
 * here can fail the boot or crash the process (a rejection would trip `unhandledRejection`).
 */
export class StartupIngestionTrigger implements OnApplicationBootstrap {
  constructor(
    private readonly ingestion: IngestionService,
    private readonly repository: VehicleRepositoryPort,
    private readonly config: Pick<AppConfigService, 'features' | 'ingestion'>,
    private readonly logger: IngestionLogger,
    private readonly now: () => number = Date.now,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.features.ingestOnStartup) return;
    void this.runIfStale();
  }

  /** Resolves once the check, and the run it may start, are over. Never rejects. */
  async runIfStale(): Promise<void> {
    try {
      const last = await this.repository.findLatestRun(['SUCCEEDED', 'PARTIAL']);
      const maxAgeMs = this.config.ingestion.staleAfterHours * MS_PER_HOUR;
      const ageMs = last?.finishedAt == null ? null : this.now() - last.finishedAt.getTime();
      if (ageMs !== null && ageMs <= maxAgeMs) {
        this.logger.info(
          { event: 'ingestion.startup_fresh', lastRunId: last?.id, ageMs },
          'Snapshot is fresh, skipping startup ingestion',
        );
        return;
      }
      await this.ingestion.run('STARTUP');
    } catch (error) {
      this.logger.error(
        {
          event: 'ingestion.startup_failed',
          err: error instanceof AppError ? error.toLog() : error,
        },
        'Startup ingestion could not run',
      );
    }
  }
}
