import { AbortedError } from '../../../../src/common/errors/index.js';
import { mapWithConcurrency } from '../../../../src/vehicles/application/concurrency.js';

/** Calls that stay pending until the test settles them, so interleavings are deterministic. */
function controllable<T>() {
  const pending = new Map<number, PromiseWithResolvers<T>>();
  const started: number[] = [];
  const fn = vi.fn<(item: number, index: number) => Promise<T>>((item) => {
    const deferred = Promise.withResolvers<T>();
    pending.set(item, deferred);
    started.push(item);
    return deferred.promise;
  });
  const resolve = (item: number, value: T): void => {
    pending.get(item)?.resolve(value);
  };
  const reject = (item: number, error: unknown): void => {
    pending.get(item)?.reject(error);
  };
  return { fn, started, resolve, reject };
}

/** Lets queued promise callbacks run. */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('mapWithConcurrency', () => {
  it('returns results in input order, whatever order the calls finish in', async () => {
    const calls = controllable<string>();
    const promise = mapWithConcurrency([0, 1, 2, 3], 4, calls.fn);
    for (const item of [3, 1, 0, 2]) calls.resolve(item, `r${item}`);
    await expect(promise).resolves.toEqual(['r0', 'r1', 'r2', 'r3']);
  });

  it('never has more than `concurrency` calls in flight', async () => {
    let active = 0;
    let peak = 0;
    const items = Array.from({ length: 25 }, (_, index) => index);
    const results = await mapWithConcurrency(items, 3, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await flush();
      active -= 1;
      return item * 2;
    });
    expect(peak).toBe(3);
    expect(results).toEqual(items.map((item) => item * 2));
  });

  it('starts the next item as soon as a slot frees up', async () => {
    const calls = controllable<number>();
    const promise = mapWithConcurrency([0, 1, 2, 3], 2, calls.fn);
    await flush();
    expect(calls.started).toEqual([0, 1]);
    calls.resolve(1, 1);
    await flush();
    expect(calls.started).toEqual([0, 1, 2]);
    calls.resolve(0, 0);
    calls.resolve(2, 2);
    await flush();
    calls.resolve(3, 3);
    await expect(promise).resolves.toEqual([0, 1, 2, 3]);
  });

  it('passes each item with its index', async () => {
    const fn = vi.fn<(item: string, index: number) => Promise<string>>((item, index) =>
      Promise.resolve(`${index}:${item}`),
    );
    await expect(mapWithConcurrency(['a', 'b'], 5, fn)).resolves.toEqual(['0:a', '1:b']);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('returns [] for no items without calling fn', async () => {
    const fn = vi.fn<(item: number) => Promise<number>>();
    await expect(mapWithConcurrency([], 3, fn)).resolves.toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity])('rejects concurrency %s', async (concurrency) => {
    await expect(mapWithConcurrency([1], concurrency, () => Promise.resolve(1))).rejects.toThrow(
      RangeError,
    );
  });

  describe('when a call rejects', () => {
    it('starts nothing new, waits for in-flight calls, then rejects with the first error', async () => {
      const calls = controllable<number>();
      const boom = new Error('boom');
      let settled = false;
      const promise = mapWithConcurrency([0, 1, 2, 3, 4], 2, calls.fn).finally(() => {
        settled = true;
      });
      await flush();
      calls.reject(1, boom);
      await flush();
      expect(calls.started).toEqual([0, 1]);
      expect(settled).toBe(false);

      calls.resolve(0, 0);
      await expect(promise).rejects.toBe(boom);
      expect(calls.started).toEqual([0, 1]);
    });

    it('keeps the first error when several calls fail', async () => {
      const calls = controllable<number>();
      const promise = mapWithConcurrency([0, 1], 2, calls.fn);
      await flush();
      calls.reject(1, new Error('first'));
      await flush();
      calls.reject(0, new Error('second'));
      await expect(promise).rejects.toThrow('first');
    });
  });

  describe('with an AbortSignal', () => {
    it('does not start when the signal is already aborted', async () => {
      const fn = vi.fn<(item: number) => Promise<number>>();
      await expect(
        mapWithConcurrency([1, 2], 2, fn, { signal: AbortSignal.abort() }),
      ).rejects.toBeInstanceOf(AbortedError);
      expect(fn).not.toHaveBeenCalled();
    });

    it('stops starting items on abort and rejects once in-flight calls settle', async () => {
      const calls = controllable<number>();
      const controller = new AbortController();
      const promise = mapWithConcurrency([0, 1, 2, 3], 2, calls.fn, { signal: controller.signal });
      await flush();
      controller.abort();
      calls.resolve(0, 0);
      calls.resolve(1, 1);
      await expect(promise).rejects.toBeInstanceOf(AbortedError);
      expect(calls.started).toEqual([0, 1]);
    });

    it('still returns the results if every item had already started', async () => {
      const calls = controllable<number>();
      const controller = new AbortController();
      const promise = mapWithConcurrency([0, 1], 2, calls.fn, { signal: controller.signal });
      await flush();
      controller.abort();
      calls.resolve(0, 0);
      calls.resolve(1, 1);
      await expect(promise).resolves.toEqual([0, 1]);
    });
  });
});
