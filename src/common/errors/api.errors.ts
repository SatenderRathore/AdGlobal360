import { AppError } from './app-error.js';

export class InvalidInputError extends AppError {
  readonly code = 'BAD_USER_INPUT';
  readonly retryable = false;

  constructor(message: string, context: Readonly<Record<string, unknown>> = {}) {
    super(message, context);
  }
}

export class UnauthenticatedError extends AppError {
  readonly code = 'UNAUTHENTICATED';
  readonly retryable = false;

  constructor() {
    super('A valid x-api-key header is required');
  }
}

export class FeatureDisabledError extends AppError {
  readonly code = 'FEATURE_DISABLED';
  readonly retryable = false;

  constructor(feature: string) {
    super(`The ${feature} feature is disabled`, { feature });
  }
}

export class IngestionAlreadyRunningError extends AppError {
  readonly code = 'INGESTION_ALREADY_RUNNING';
  readonly retryable = true;

  constructor(activeRunId: string | null = null) {
    super('An ingestion run is already in progress', { activeRunId });
  }
}

export const CLIENT_SAFE_ERROR_CODES: ReadonlySet<string> = new Set([
  'BAD_USER_INPUT',
  'UNAUTHENTICATED',
  'FEATURE_DISABLED',
  'INGESTION_ALREADY_RUNNING',
]);
