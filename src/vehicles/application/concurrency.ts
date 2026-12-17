import { throwIfAborted } from '../../common/errors/index.js';

export interface MapWithConcurrencyOptions {
  /** Stops starting new items; in-flight ones should observe the same signal themselves. */
  readonly signal?: AbortSignal;
}

/**
 * Maps `items` through `fn` with at most `concurrency` calls in flight; results keep input order.
 *
 * A fixed pool of workers pulls the next index from a shared cursor. That's safe without locks:
 * JavaScript runs one callback at a time and `cursor++` happens synchronously.
 *
 * Failure semantics (structured concurrency): if `fn` rejects or `signal` aborts, no new items
 * start, the calls already in flight are awaited (nothing keeps running after this settles),
 * then it rejects with the first error, or `AbortedError`. The ingestion fan-out passes an `fn`
 * that never rejects (it returns a `Result`), so one failed make can't sink the batch.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
  options: MapWithConcurrencyOptions = {},
): Promise<R[]> {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError(`concurrency must be a positive integer, got ${concurrency}`);
  }
  const { signal } = options;
  throwIfAborted(signal);

  const results = Array.from<R>({ length: items.length });
  let cursor = 0;
  let failure: { readonly error: unknown } | undefined;

  const worker = async (): Promise<void> => {
    while (failure === undefined && signal?.aborted !== true && cursor < items.length) {
      const index = cursor++;
      try {
        results[index] = await fn(items[index] as T, index);
      } catch (error) {
        failure ??= { error };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));

  if (failure !== undefined) throw failure.error;
  // Stopped before starting every item, so the results are incomplete.
  if (cursor < items.length) throwIfAborted(signal);
  return results;
}
