import { throwIfAborted } from '../../common/errors/index.js';

export interface MapWithConcurrencyOptions {
  readonly signal?: AbortSignal;
}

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
  if (cursor < items.length) throwIfAborted(signal);
  return results;
}
