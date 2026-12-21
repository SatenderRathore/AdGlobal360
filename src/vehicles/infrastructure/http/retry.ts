import { AbortedError, throwIfAborted } from '../../../common/errors/index.js';

export interface RetryPolicy {
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
}

export interface RetryEvent<E = unknown> {
  readonly attempt: number;
  readonly delayMs: number;
  readonly error: E;
}

export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface RetryOptions<E = unknown> extends RetryPolicy {
  readonly isRetryable: (error: unknown) => error is E;
  readonly retryAfterMs?: (error: E) => number | undefined;
  readonly onRetry?: (event: RetryEvent<E>) => void;
  readonly signal?: AbortSignal;
  readonly sleep?: Sleep;
  readonly random?: () => number;
}

export function fullJitterDelay(
  retry: number,
  policy: Pick<RetryPolicy, 'baseDelayMs' | 'maxDelayMs'>,
  random: () => number = Math.random,
): number {
  const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** retry);
  return Math.floor(random() * ceiling);
}

export function nextRetryDelay(
  retry: number,
  options: Pick<RetryOptions, 'baseDelayMs' | 'maxDelayMs'>,
  requestedMs: number | undefined,
  random: () => number = Math.random,
): number | undefined {
  const jitter = fullJitterDelay(retry, options, random);
  if (requestedMs === undefined) return jitter;
  if (requestedMs > options.maxDelayMs) return undefined;
  return Math.min(requestedMs + jitter, options.maxDelayMs);
}

export async function withRetry<T, E>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions<E>,
): Promise<T> {
  const { signal, sleep = abortableSleep, random = Math.random } = options;
  for (let attempt = 1; ; attempt += 1) {
    throwIfAborted(signal);
    try {
      return await operation(attempt);
    } catch (error) {
      const retry = attempt - 1;
      if (retry >= options.maxRetries || !options.isRetryable(error)) throw error;
      const delayMs = nextRetryDelay(retry, options, options.retryAfterMs?.(error), random);
      if (delayMs === undefined) throw error;
      options.onRetry?.({ attempt, delayMs, error });
      await sleep(delayMs, signal);
    }
  }
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal === undefined) {
      setTimeout(resolve, ms);
      return;
    }
    if (signal.aborted) {
      reject(AbortedError.fromSignal(signal));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(AbortedError.fromSignal(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
