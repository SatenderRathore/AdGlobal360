import { AppError } from './app-error.js';

/**
 * A database operation failed. `retryable` is true only for failures that a repeat can fix:
 * the connection (or the pool) was unavailable, or the transaction lost a serialization or
 * deadlock race. Constraint violations and bad SQL are not retryable.
 */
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

/**
 * The run no longer holds the ingestion lock (another process declared it abandoned), so its
 * snapshot must not be committed. Never retried: the run is over.
 */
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
