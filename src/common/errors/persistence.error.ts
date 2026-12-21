import { AppError } from './app-error.js';

export class PersistenceError extends AppError {
  readonly code = 'PERSISTENCE_ERROR';
  readonly retryable: boolean;

  constructor(
    message: string,
    retryable: boolean,
    context: Readonly<Record<string, unknown>> = {},
    options?: ErrorOptions,
  ) {
    super(message, context, options);
    this.retryable = retryable;
  }
}

export class IngestionLockLostError extends AppError {
  readonly code = 'INGESTION_LOCK_LOST';
  readonly retryable = false;

  constructor(runId: string, status: string | null) {
    super(
      status === null
        ? `Ingestion run ${runId} does not exist`
        : `Ingestion run ${runId} is ${status}, no longer RUNNING`,
      { runId, status },
    );
  }
}
