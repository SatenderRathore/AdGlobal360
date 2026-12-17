import { AbortedError } from '../../../../src/common/errors/index.js';
import {
  abortableSleep,
  fullJitterDelay,
  nextRetryDelay,
  type RetryEvent,
  type RetryOptions,
  type Sleep,
  withRetry,
} from '../../../../src/vehicles/infrastructure/http/retry.js';
import { catchRejection } from '../../../helpers/catch-error.js';

class Transient extends Error {
  constructor(readonly retryAfterMs?: number) {
    super('transient');
  }
}
class Permanent extends Error {}

const policy = { baseDelayMs: 100, maxDelayMs: 1_000 };

describe('fullJitterDelay', () => {
  it('draws uniformly from [0, base * 2^retry)', () => {
    expect(fullJitterDelay(0, policy, () => 0)).toBe(0);
    expect(fullJitterDelay(0, policy, () => 0.5)).toBe(50);
    expect(fullJitterDelay(0, policy, () => 0.999_999)).toBe(99);
  });

  it('doubles the ceiling on every retry', () => {
    const almostOne = (): number => 0.999_999;
    expect([0, 1, 2, 3].map((retry) => fullJitterDelay(retry, policy, almostOne))).toEqual([
      99, 199, 399, 799,
    ]);
  });

  it('never exceeds maxDelayMs, even after many retries', () => {
    expect(fullJitterDelay(4, policy, () => 0.999_999)).toBe(999);
    expect(fullJitterDelay(2_000, policy, () => 0.999_999)).toBe(999);
  });
});

describe('nextRetryDelay', () => {
  const half = (): number => 0.5;

  it('uses the jittered backoff when the upstream asked for nothing', () => {
    expect(nextRetryDelay(1, policy, undefined, half)).toBe(100);
  });

  it('waits at least as long as Retry-After asks, plus jitter', () => {
    expect(nextRetryDelay(0, policy, 300, half)).toBe(350);
  });

  it('caps Retry-After plus jitter at maxDelayMs', () => {
    expect(nextRetryDelay(3, policy, 900, half)).toBe(1_000);
  });

  it('stops retrying when Retry-After exceeds maxDelayMs', () => {
    expect(nextRetryDelay(0, policy, 1_001, half)).toBeUndefined();
  });
});

describe('withRetry', () => {
  function setup(overrides: Partial<RetryOptions<Transient>> = {}) {
    const sleep = vi.fn<Sleep>(() => Promise.resolve());
    const onRetry = vi.fn<(event: RetryEvent<Transient>) => void>();
    const options: RetryOptions<Transient> = {
      maxRetries: 3,
      ...policy,
      isRetryable: (error): error is Transient => error instanceof Transient,
      retryAfterMs: (error) => error.retryAfterMs,
      onRetry,
      sleep,
      random: () => 0.5,
      ...overrides,
    };
    return { options, sleep, onRetry };
  }

  /** An operation that fails with the given errors, in order, then resolves with 'done'. */
  function failingWith(...errors: Error[]) {
    return vi.fn<(attempt: number) => Promise<string>>((attempt) => {
      const error = errors[attempt - 1];
      return error === undefined ? Promise.resolve('done') : Promise.reject(error);
    });
  }

  it('returns the first success without waiting', async () => {
    const { options, sleep } = setup();
    const operation = failingWith();
    await expect(withRetry(operation, options)).resolves.toBe('done');
    expect(operation).toHaveBeenCalledExactlyOnceWith(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries retryable failures with growing, jittered waits', async () => {
    const { options, sleep, onRetry } = setup();
    const first = new Transient();
    const operation = failingWith(first, new Transient());
    await expect(withRetry(operation, options)).resolves.toBe('done');
    expect(operation.mock.calls).toEqual([[1], [2], [3]]);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([50, 100]);
    expect(onRetry).toHaveBeenNthCalledWith(1, { attempt: 1, delayMs: 50, error: first });
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('rethrows a non-retryable error immediately', async () => {
    const { options, sleep } = setup();
    const permanent = new Permanent('bad request');
    const operation = failingWith(permanent);
    await expect(withRetry(operation, options)).rejects.toBe(permanent);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('gives up after maxRetries and rethrows the last error', async () => {
    const { options } = setup({ maxRetries: 2 });
    const last = new Transient();
    const operation = failingWith(new Transient(), new Transient(), last);
    await expect(withRetry(operation, options)).rejects.toBe(last);
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it('makes a single attempt when maxRetries is 0', async () => {
    const { options } = setup({ maxRetries: 0 });
    const operation = failingWith(new Transient());
    await expect(withRetry(operation, options)).rejects.toBeInstanceOf(Transient);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('honors Retry-After', async () => {
    const { options, sleep } = setup();
    await withRetry(failingWith(new Transient(400)), options);
    expect(sleep).toHaveBeenCalledWith(450, undefined);
  });

  it('fails fast when Retry-After is longer than the retry budget', async () => {
    const { options, sleep } = setup();
    const throttled = new Transient(5_000);
    await expect(withRetry(failingWith(throttled), options)).rejects.toBe(throttled);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('works without a Retry-After extractor or onRetry hook', async () => {
    const { options } = setup();
    const { retryAfterMs: _r, onRetry: _o, ...bare } = options;
    await expect(withRetry(failingWith(new Transient(5_000)), bare)).resolves.toBe('done');
  });

  it('does not start when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const { options } = setup({ signal: controller.signal });
    const operation = failingWith();
    await expect(withRetry(operation, options)).rejects.toBeInstanceOf(AbortedError);
    expect(operation).not.toHaveBeenCalled();
  });

  describe('with real (fake-timer) waits', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('waits on timers between attempts by default', async () => {
      const operation = failingWith(new Transient());
      const promise = withRetry(operation, { ...setup().options, sleep: undefined });
      await vi.advanceTimersByTimeAsync(49);
      expect(operation).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(promise).resolves.toBe('done');
      expect(operation).toHaveBeenCalledTimes(2);
    });

    it('stops during a backoff wait when the signal aborts', async () => {
      const controller = new AbortController();
      const operation = failingWith(new Transient());
      const promise = withRetry(operation, {
        ...setup().options,
        sleep: undefined,
        signal: controller.signal,
      });
      await vi.advanceTimersByTimeAsync(10);
      controller.abort(new Error('shutdown'));
      const error = await catchRejection(promise, AbortedError);
      expect(error.cause).toEqual(new Error('shutdown'));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(operation).toHaveBeenCalledTimes(1);
    });
  });
});

describe('abortableSleep', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves after the delay, with or without a signal', async () => {
    const plain = vi.fn<() => void>();
    const withSignal = vi.fn<() => void>();
    void abortableSleep(100).then(plain);
    void abortableSleep(100, new AbortController().signal).then(withSignal);
    await vi.advanceTimersByTimeAsync(99);
    expect(plain).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(plain).toHaveBeenCalled();
    expect(withSignal).toHaveBeenCalled();
  });

  it('rejects at once for an already aborted signal', async () => {
    await expect(abortableSleep(100, AbortSignal.abort())).rejects.toBeInstanceOf(AbortedError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects on abort and clears its timer', async () => {
    const controller = new AbortController();
    const promise = abortableSleep(10_000, controller.signal);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    await expect(promise).rejects.toBeInstanceOf(AbortedError);
    expect(vi.getTimerCount()).toBe(0);
  });
});
