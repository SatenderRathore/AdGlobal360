import { IngestionAlreadyRunningError } from '../../common/errors/index.js';
import type { IngestionRun } from '../domain/ingestion-run.js';
import type { IngestionService } from './ingestion.service.js';

export class ManualIngestionService {
  constructor(private readonly ingestion: Pick<IngestionService, 'run'>) {}

  start(): Promise<IngestionRun> {
    return new Promise<IngestionRun>((resolve, reject) => {
      this.ingestion.run('MANUAL', { onStarted: resolve }).then(
        (result) => {
          if (result.kind === 'skipped') {
            reject(new IngestionAlreadyRunningError(result.activeRun?.id ?? null));
          }
        },
        (error: unknown) => reject(error instanceof Error ? error : new Error(String(error))),
      );
    });
  }
}
