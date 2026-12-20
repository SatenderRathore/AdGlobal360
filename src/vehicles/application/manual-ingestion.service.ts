import { IngestionAlreadyRunningError } from '../../common/errors/index.js';
import type { IngestionRun } from '../domain/ingestion-run.js';
import type { IngestionService } from './ingestion.service.js';

/**
 * Starts an ingestion for the API and returns as soon as the run row exists (RUNNING), without
 * waiting for the 20-minute pipeline. Progress is visible through `latestIngestionRun`.
 */
export class ManualIngestionService {
  constructor(private readonly ingestion: Pick<IngestionService, 'run'>) {}

  /**
   * Rejects with `IngestionAlreadyRunningError` when another run holds the lock, and with the
   * underlying error when the lock can't be taken at all (database down). Once the run has
   * started its outcome is the run's own business: it is recorded and logged by the service.
   */
  start(): Promise<IngestionRun> {
    return new Promise<IngestionRun>((resolve, reject) => {
      this.ingestion.run('MANUAL', { onStarted: resolve }).then(
        (result) => {
          // A finished run already resolved through `onStarted`; only a skipped one gets here
          // unresolved (settling a promise twice is a no-op).
          if (result.kind === 'skipped') {
            reject(new IngestionAlreadyRunningError(result.activeRun?.id ?? null));
          }
        },
        (error: unknown) => reject(error instanceof Error ? error : new Error(String(error))),
      );
    });
  }
}
