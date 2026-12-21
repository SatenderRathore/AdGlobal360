import { AppError } from './app-error.js';
import { BODY_SAMPLE_LENGTH } from './xml-parse.error.js';

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status !== 501 && status !== 505);
}

export interface HttpStatusErrorDetails {
  readonly status: number;
  readonly url: string;
  readonly body: string;
  readonly retryAfterMs?: number | undefined;
}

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
