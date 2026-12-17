import {
  AbortedError,
  HttpStatusError,
  NetworkError,
  throwIfAborted,
} from '../../../common/errors/index.js';
import { parseRetryAfter } from './retry-after.js';

/** The subset of `fetch` this module uses, so tests can inject a fake. */
export type FetchFn = (input: URL, init: RequestInit) => Promise<Response>;

export interface FetchTextOptions {
  /** Per-attempt deadline covering headers and body. */
  readonly timeoutMs: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  /** Defaults to the global `fetch` (undici, keep-alive). */
  readonly fetch?: FetchFn;
}

export interface TextResponse {
  readonly status: number;
  readonly body: string;
}

/**
 * One HTTP GET, with every failure translated into the error taxonomy (ROADMAP §7):
 *
 * | What happened                               | Error                         | Retryable |
 * |---------------------------------------------|-------------------------------|-----------|
 * | caller's `signal` aborted                   | `AbortedError`                | no        |
 * | deadline hit (headers or body)              | `NetworkError('timeout')`     | yes       |
 * | DNS, refused, reset, socket closed mid-body | `NetworkError('connection')`  | yes       |
 * | non-2xx status                              | `HttpStatusError`             | 408/429/5xx |
 *
 * Anything else (a bug, not the network) is rethrown untouched, so it is never retried.
 */
export async function fetchText(url: URL, options: FetchTextOptions): Promise<TextResponse> {
  const { timeoutMs, signal, fetch: fetchFn = globalThis.fetch } = options;
  const context = { url: url.href };
  throwIfAborted(signal, context);

  const deadline = AbortSignal.timeout(timeoutMs);
  const combined = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);

  let response: Response;
  let body: string;
  try {
    response = await fetchFn(url, {
      method: 'GET',
      headers: { ...options.headers },
      signal: combined,
    });
    // Same signal: the deadline also covers a body that trickles in slowly. The body is read
    // for error statuses too, which frees the keep-alive connection and gives a log sample.
    body = await response.text();
  } catch (error) {
    if (signal?.aborted === true) throw AbortedError.fromSignal(signal, context);
    if (deadline.aborted) {
      throw new NetworkError(
        'timeout',
        `Request timed out after ${timeoutMs} ms`,
        { ...context, timeoutMs },
        { cause: error },
      );
    }
    // Node's fetch reports every transport failure as a TypeError ("fetch failed",
    // "terminated") whose `cause` carries the system or undici code.
    if (error instanceof TypeError) {
      const cause: unknown = error.cause;
      const causeCode = hasStringProperty(cause, 'code') ? cause.code : undefined;
      const reason = hasStringProperty(cause, 'message') ? cause.message : error.message;
      throw new NetworkError(
        'connection',
        `Request failed: ${reason}`,
        { ...context, ...(causeCode === undefined ? {} : { causeCode }) },
        { cause: error },
      );
    }
    throw error;
  }

  if (!response.ok) {
    throw new HttpStatusError({
      status: response.status,
      url: url.href,
      body,
      retryAfterMs: parseRetryAfter(response.headers.get('retry-after')),
    });
  }
  return { status: response.status, body };
}

function hasStringProperty<K extends string>(value: unknown, key: K): value is Record<K, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>)[key] === 'string'
  );
}
