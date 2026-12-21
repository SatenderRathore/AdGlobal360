import { AppError } from './app-error.js';

export type NetworkFailureKind = 'timeout' | 'connection';

export class NetworkError extends AppError {
  readonly code = 'NETWORK_ERROR';
  readonly retryable = true;

  constructor(
    readonly kind: NetworkFailureKind,
    message: string,
    context: Readonly<Record<string, unknown>> = {},
    options?: ErrorOptions,
  ) {
    super(message, { ...context, kind }, options);
  }
}
