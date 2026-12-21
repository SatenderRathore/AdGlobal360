import { AppError } from './app-error.js';

export class AbortedError extends AppError {
  readonly code = 'ABORTED';
  readonly retryable = false;

  constructor(context: Readonly<Record<string, unknown>> = {}, options?: ErrorOptions) {
    super('Operation aborted by the caller', context, options);
  }

  static fromSignal(
    signal: AbortSignal,
    context: Readonly<Record<string, unknown>> = {},
  ): AbortedError {
    return new AbortedError(context, { cause: signal.reason });
  }
}

export function throwIfAborted(
  signal: AbortSignal | undefined,
  context: Readonly<Record<string, unknown>> = {},
): void {
  if (signal?.aborted === true) throw AbortedError.fromSignal(signal, context);
}
