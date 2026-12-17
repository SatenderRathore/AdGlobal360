import { AppError } from './app-error.js';

/**
 * The caller cancelled the operation through its `AbortSignal` (for example on shutdown).
 * Never retried, and distinct from a timeout, which is a `NetworkError`.
 */
export class AbortedError extends AppError {
  readonly code = 'ABORTED';
  readonly retryable = false;

  constructor(context: Readonly<Record<string, unknown>> = {}, options?: ErrorOptions) {
    super('Operation aborted by the caller', context, options);
  }

  /** Wraps the signal's reason as the `cause`, so the original abort reason stays inspectable. */
  static fromSignal(
    signal: AbortSignal,
    context: Readonly<Record<string, unknown>> = {},
  ): AbortedError {
    return new AbortedError(context, { cause: signal.reason });
  }
}

/** Throws `AbortedError` if `signal` is already aborted. */
export function throwIfAborted(
  signal: AbortSignal | undefined,
  context: Readonly<Record<string, unknown>> = {},
): void {
  if (signal?.aborted === true) throw AbortedError.fromSignal(signal, context);
}
