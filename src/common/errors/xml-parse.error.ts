import { AppError } from './app-error.js';

/** Characters of the offending payload kept for diagnostics (enough to spot an HTML error page). */
export const BODY_SAMPLE_LENGTH = 200;

/**
 * The upstream body is not well-formed XML (empty, truncated, HTML error page, ...).
 * Not retryable at this layer: the HTTP client already retried transport failures.
 */
export class XmlParseError extends AppError {
  readonly code = 'XML_PARSE_ERROR';
  readonly retryable = false;

  constructor(reason: string, xml: string, context: Readonly<Record<string, unknown>> = {}) {
    super(`Malformed XML: ${reason}`, {
      ...context,
      reason,
      bodySample: xml.slice(0, BODY_SAMPLE_LENGTH),
    });
  }
}
