import { AppError } from './app-error.js';

export const BODY_SAMPLE_LENGTH = 200;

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
