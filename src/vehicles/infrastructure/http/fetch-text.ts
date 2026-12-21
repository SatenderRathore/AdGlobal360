import {
  AbortedError,
  HttpStatusError,
  NetworkError,
  throwIfAborted,
} from '../../../common/errors/index.js';
import { parseRetryAfter } from './retry-after.js';

export type FetchFn = (input: URL, init: RequestInit) => Promise<Response>;

export interface FetchTextOptions {
  readonly timeoutMs: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  readonly fetch?: FetchFn;
}

export interface TextResponse {
  readonly status: number;
  readonly body: string;
}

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
