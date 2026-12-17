import {
  AbortedError,
  BODY_SAMPLE_LENGTH,
  HttpStatusError,
  isRetryableStatus,
  NetworkError,
  throwIfAborted,
} from '../../../src/common/errors/index.js';
import { catchError } from '../../helpers/catch-error.js';

describe('isRetryableStatus', () => {
  it.each([408, 429, 500, 502, 503, 504, 599])('retries %i', (status) => {
    expect(isRetryableStatus(status)).toBe(true);
  });

  it.each([200, 400, 401, 403, 404, 410, 422, 501, 505])('does not retry %i', (status) => {
    expect(isRetryableStatus(status)).toBe(false);
  });
});

describe('HttpStatusError', () => {
  const url = 'https://example.test/x';

  it('is retryable for transient statuses only', () => {
    expect(new HttpStatusError({ status: 503, url, body: '' }).retryable).toBe(true);
    expect(new HttpStatusError({ status: 404, url, body: '' }).retryable).toBe(false);
  });

  it('logs the status, url, Retry-After and a bounded body sample', () => {
    const error = new HttpStatusError({
      status: 429,
      url,
      body: 'x'.repeat(BODY_SAMPLE_LENGTH + 50),
      retryAfterMs: 2000,
    });
    expect(error.message).toBe('Upstream responded with HTTP 429');
    expect(error).toMatchObject({ code: 'HTTP_STATUS_ERROR', status: 429, retryAfterMs: 2000 });
    expect(error.toLog()).toEqual({
      name: 'HttpStatusError',
      code: 'HTTP_STATUS_ERROR',
      message: 'Upstream responded with HTTP 429',
      retryable: true,
      url,
      status: 429,
      retryAfterMs: 2000,
      bodySample: 'x'.repeat(BODY_SAMPLE_LENGTH),
    });
  });

  it('leaves retryAfterMs out of the log when the header was absent', () => {
    const error = new HttpStatusError({ status: 500, url, body: 'oops' });
    expect(error.retryAfterMs).toBeUndefined();
    expect(error.toLog()).not.toHaveProperty('retryAfterMs');
  });
});

describe('NetworkError', () => {
  it('is always retryable and records its kind and cause', () => {
    const cause = new TypeError('fetch failed');
    const error = new NetworkError('timeout', 'Request timed out', { url: 'u' }, { cause });
    expect(error).toMatchObject({ code: 'NETWORK_ERROR', retryable: true, kind: 'timeout' });
    expect(error.cause).toBe(cause);
    expect(error.toLog()).toMatchObject({ url: 'u', kind: 'timeout' });
  });
});

describe('AbortedError', () => {
  it('is never retryable and keeps the abort reason as its cause', () => {
    const controller = new AbortController();
    const reason = new Error('shutting down');
    controller.abort(reason);
    const error = AbortedError.fromSignal(controller.signal, { url: 'u' });
    expect(error).toMatchObject({ code: 'ABORTED', retryable: false, context: { url: 'u' } });
    expect(error.cause).toBe(reason);
  });

  it('throwIfAborted throws only for an aborted signal', () => {
    const controller = new AbortController();
    expect(() => {
      throwIfAborted(undefined);
    }).not.toThrow();
    expect(() => {
      throwIfAborted(controller.signal);
    }).not.toThrow();
    controller.abort();
    const error = catchError(() => {
      throwIfAborted(controller.signal, { step: 'x' });
    }, AbortedError);
    expect(error.context).toEqual({ step: 'x' });
  });
});
