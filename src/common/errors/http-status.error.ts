import { AppError } from './app-error.js';
import { BODY_SAMPLE_LENGTH } from './xml-parse.error.js';

/**
 * Statuses worth repeating: the upstream is overloaded, rate limiting or briefly broken.
 * Other 4xx mean the request itself is wrong, and 501/505 mean "this will never work".
 */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status !== 501 && status !== 505);
}

export interface HttpStatusErrorDetails {
  readonly status: number;
  readonly url: string;
  readonly body: string;
  /** From the `Retry-After` header, when the upstream sent a valid one. */
  readonly retryAfterMs?: number | undefined;
}

/** The upstream answered with a non-2xx status. Retryable for 408, 429 and transient 5xx only. */
export class HttpStatusError extends AppError {
  readonly code = 'HTTP_STATUS_ERROR';
  readonly retryable: boolean;
  readonly status: number;
  readonly retryAfterMs: number | undefined;

  constructor({ status, url, body, retryAfterMs }: HttpStatusErrorDetails) {
    super(`Upstream responded with HTTP ${status}`, {
      url,
      status,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      bodySample: body.slice(0, BODY_SAMPLE_LENGTH),
    });
    this.status = status;
    this.retryable = isRetryableStatus(status);
    this.retryAfterMs = retryAfterMs;
  }
}
