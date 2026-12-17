import { AbortedError, throwIfAborted } from '../../../common/errors/index.js';

export interface RetryPolicy {
  /** Retries after the first attempt; `0` disables retrying. */
  readonly maxRetries: number;
  /** Backoff ceiling of the first retry; it doubles on each further retry. */
  readonly baseDelayMs: number;
  /** Upper bound for a single wait, including one asked for by `Retry-After`. */
  readonly maxDelayMs: number;
}

export interface RetryEvent<E = unknown> {
  /** The attempt that just failed (1-based). */
  readonly attempt: number;
  readonly delayMs: number;
  readonly error: E;
}

/** Waits `ms`, or rejects with `AbortedError` as soon as `signal` aborts. */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface RetryOptions<E = unknown> extends RetryPolicy {
  /**
   * Only errors this approves are retried; anything else is rethrown at once. As a type guard
   * it also types the error that `retryAfterMs` and `onRetry` receive.
   */
  readonly isRetryable: (error: unknown) => error is E;
  /** The wait the upstream asked for (`Retry-After`), if any. */
  readonly retryAfterMs?: (error: E) => number | undefined;
  readonly onRetry?: (event: RetryEvent<E>) => void;
  readonly signal?: AbortSignal;
  /** Injected in tests; defaults to a timer-based, abortable sleep. */
  readonly sleep?: Sleep;
  /** Injected in tests; defaults to `Math.random`. */
  readonly random?: () => number;
}

/**
 * Exponential backoff with full jitter: a uniform random wait in `[0, min(max, base * 2^retry))`.
 * Randomizing the whole interval (not just adding a little noise) spreads the retries of many
 * concurrent callers evenly, so a brief upstream outage doesn't come back as a synchronized storm.
 * See the AWS Architecture Blog post "Exponential Backoff and Jitter".
 *
 * @param retry 0 for the first retry, 1 for the second, ...
 */
export function fullJitterDelay(
  retry: number,
  policy: Pick<RetryPolicy, 'baseDelayMs' | 'maxDelayMs'>,
  random: () => number = Math.random,
): number {
  const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** retry);
  return Math.floor(random() * ceiling);
}

/**
 * How long to wait before the next attempt, or `undefined` to stop retrying.
 *
 * With `Retry-After` the wait is never shorter than the upstream asked (jitter is added on top,
 * so callers that got the same header don't return in lockstep) and never longer than
 * `maxDelayMs`. If the upstream asks for more than `maxDelayMs`, the call fails now instead of
 * holding a worker hostage; the ingestion failure policy then decides what that means.
 */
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

/**
 * Runs `operation` until it succeeds, it fails with an error that isn't retryable, or the
 * retries run out; then rethrows the last error. Aborting `signal` stops it at the next
 * attempt or during a wait, with `AbortedError`.
 */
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

/** Default `Sleep`: a plain timer (fake-timer friendly) that an `AbortSignal` can cut short. */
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
