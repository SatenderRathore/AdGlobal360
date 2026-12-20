import { AppError } from './app-error.js';

/**
 * Errors the API reports to clients on purpose. Their `code` is part of the public GraphQL
 * contract (`extensions.code`), and their message is safe to show: it never contains internals.
 */

/** The request is well-formed GraphQL but a value is out of range (page size, cursor, ...). */
export class InvalidInputError extends AppError {
  readonly code = 'BAD_USER_INPUT';
  readonly retryable = false;

  constructor(message: string, context: Readonly<Record<string, unknown>> = {}) {
    super(message, context);
  }
}

/** The caller did not present a valid admin API key. */
export class UnauthenticatedError extends AppError {
  readonly code = 'UNAUTHENTICATED';
  readonly retryable = false;

  constructor() {
    super('A valid x-api-key header is required');
  }
}

/** The operation exists but is switched off by a feature flag. */
export class FeatureDisabledError extends AppError {
  readonly code = 'FEATURE_DISABLED';
  readonly retryable = false;

  constructor(feature: string) {
    super(`The ${feature} feature is disabled`, { feature });
  }
}

/** An ingestion run already holds the lock (in this process or another replica). */
export class IngestionAlreadyRunningError extends AppError {
  readonly code = 'INGESTION_ALREADY_RUNNING';
  readonly retryable = true;

  constructor(activeRunId: string | null = null) {
    super('An ingestion run is already in progress', { activeRunId });
  }
}

/** Codes whose messages are safe to return to GraphQL clients unchanged. */
export const CLIENT_SAFE_ERROR_CODES: ReadonlySet<string> = new Set([
  'BAD_USER_INPUT',
  'UNAUTHENTICATED',
  'FEATURE_DISABLED',
  'INGESTION_ALREADY_RUNNING',
]);
