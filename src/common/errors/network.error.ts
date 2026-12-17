import { AppError } from './app-error.js';

/**
 * How a request failed before an HTTP status arrived: the per-attempt deadline expired,
 * or DNS/TCP/TLS/the socket failed (including a connection dropped mid-body).
 */
export type NetworkFailureKind = 'timeout' | 'connection';

/** Transport-level failure talking to an upstream. Always retryable: the next attempt may succeed. */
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
