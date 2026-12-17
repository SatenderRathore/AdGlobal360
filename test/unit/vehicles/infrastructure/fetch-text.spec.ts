import {
  AbortedError,
  HttpStatusError,
  NetworkError,
} from '../../../../src/common/errors/index.js';
import {
  type FetchFn,
  fetchText,
} from '../../../../src/vehicles/infrastructure/http/fetch-text.js';
import { catchRejection } from '../../../helpers/catch-error.js';

const url = new URL('https://vpic.example.test/api/vehicles/getallmakes?format=XML');

/** A fetch that only settles when its signal aborts, like a request to a server that hangs. */
const hangingFetch: FetchFn = (_input, init) =>
  new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => {
      reject(init.signal?.reason);
    });
  });

describe('fetchText', () => {
  it('returns the status and body of a 2xx response', async () => {
    const fetch = vi.fn<FetchFn>(() => Promise.resolve(new Response('<Response/>')));
    await expect(fetchText(url, { timeoutMs: 1_000, fetch })).resolves.toEqual({
      status: 200,
      body: '<Response/>',
    });
  });

  it('sends a GET with the given headers and an abort signal', async () => {
    const fetch = vi.fn<FetchFn>(() => Promise.resolve(new Response('')));
    await fetchText(url, { timeoutMs: 1_000, fetch, headers: { 'user-agent': 'test/1' } });
    const [input, init] = fetch.mock.calls[0] ?? [];
    expect(input).toBe(url);
    expect(init).toMatchObject({ method: 'GET', headers: { 'user-agent': 'test/1' } });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('turns a retryable status into HttpStatusError with Retry-After and a body sample', async () => {
    const fetch: FetchFn = () =>
      Promise.resolve(new Response('busy', { status: 503, headers: { 'retry-after': '2' } }));
    const error = await catchRejection(
      fetchText(url, { timeoutMs: 1_000, fetch }),
      HttpStatusError,
    );
    expect(error).toMatchObject({ status: 503, retryable: true, retryAfterMs: 2_000 });
    expect(error.context).toMatchObject({ url: url.href, bodySample: 'busy' });
  });

  it('turns other error statuses into a non-retryable HttpStatusError', async () => {
    const fetch: FetchFn = () => Promise.resolve(new Response('missing', { status: 404 }));
    const error = await catchRejection(
      fetchText(url, { timeoutMs: 1_000, fetch }),
      HttpStatusError,
    );
    expect(error).toMatchObject({ status: 404, retryable: false, retryAfterMs: undefined });
  });

  it('classifies a transport failure, keeping the system error code', async () => {
    const failure = new TypeError('fetch failed', {
      cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9'), { code: 'ECONNREFUSED' }),
    });
    const fetch: FetchFn = () => Promise.reject(failure);
    const error = await catchRejection(fetchText(url, { timeoutMs: 1_000, fetch }), NetworkError);
    expect(error).toMatchObject({ kind: 'connection', retryable: true });
    expect(error.message).toBe('Request failed: connect ECONNREFUSED 127.0.0.1:9');
    expect(error.context).toMatchObject({ url: url.href, causeCode: 'ECONNREFUSED' });
    expect(error.cause).toBe(failure);
  });

  it('classifies a transport failure that has no cause', async () => {
    const fetch: FetchFn = () => Promise.reject(new TypeError('terminated'));
    const error = await catchRejection(fetchText(url, { timeoutMs: 1_000, fetch }), NetworkError);
    expect(error.message).toBe('Request failed: terminated');
    expect(error.context).not.toHaveProperty('causeCode');
  });

  it('classifies a connection dropped while the body streams', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<Resp'));
        controller.error(new TypeError('terminated'));
      },
    });
    const fetch: FetchFn = () => Promise.resolve(new Response(body));
    const error = await catchRejection(fetchText(url, { timeoutMs: 1_000, fetch }), NetworkError);
    expect(error.kind).toBe('connection');
  });

  it('times out a request that hangs', async () => {
    const error = await catchRejection(
      fetchText(url, { timeoutMs: 20, fetch: hangingFetch }),
      NetworkError,
    );
    expect(error).toMatchObject({ kind: 'timeout', retryable: true });
    expect(error.message).toBe('Request timed out after 20 ms');
    expect(error.context).toMatchObject({ timeoutMs: 20 });
  });

  it('reports a caller abort as AbortedError, not as a timeout', async () => {
    const controller = new AbortController();
    const promise = fetchText(url, {
      timeoutMs: 5_000,
      fetch: hangingFetch,
      signal: controller.signal,
    });
    controller.abort();
    await expect(promise).rejects.toBeInstanceOf(AbortedError);
  });

  it('does not call fetch when the signal is already aborted', async () => {
    const fetch = vi.fn<FetchFn>();
    await expect(
      fetchText(url, { timeoutMs: 1_000, fetch, signal: AbortSignal.abort() }),
    ).rejects.toBeInstanceOf(AbortedError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rethrows errors that are not transport failures untouched', async () => {
    const bug = new RangeError('a bug, not the network');
    const fetch: FetchFn = () => Promise.reject(bug);
    await expect(fetchText(url, { timeoutMs: 1_000, fetch })).rejects.toBe(bug);
  });
});
