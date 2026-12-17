import { AppError, type ValidationIssue } from './app-error.js';

/**
 * Well-formed XML that does not have the shape we expect (upstream contract drift,
 * count mismatch, a response for the wrong make, ...). Not retryable.
 */
export class TransformationError extends AppError {
  readonly code = 'TRANSFORMATION_ERROR';
  readonly retryable = false;
  readonly issues: readonly ValidationIssue[];

  constructor(
    message: string,
    issues: readonly ValidationIssue[] = [],
    context: Readonly<Record<string, unknown>> = {},
  ) {
    super(message, { ...context, issues });
    this.issues = issues;
  }
}
