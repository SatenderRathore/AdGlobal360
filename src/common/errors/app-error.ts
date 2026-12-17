/**
 * Base class for every error the service raises on purpose.
 *
 * Framework-free on purpose (no Nest/HTTP imports) so domain code can throw it and
 * every layer can classify it the same way: `code` is stable and machine-readable,
 * `retryable` says whether repeating the same operation may succeed, and `context`
 * carries structured fields for logs. Values that may be secret never go in `context`.
 */
export abstract class AppError extends Error {
  abstract readonly code: string;
  abstract readonly retryable: boolean;
  readonly context: Readonly<Record<string, unknown>>;

  protected constructor(
    message: string,
    context: Readonly<Record<string, unknown>> = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
    this.context = context;
  }

  /** Structured representation for pino (`logger.error({ err: e.toLog() })`). */
  toLog(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...this.context,
    };
  }
}

/** A single validation problem, as `path: message`. Never includes the offending value. */
export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

/** Converts Zod-style issues (`{ path: PropertyKey[], message }`) into `ValidationIssue`s. */
export function toValidationIssues(
  issues: ReadonlyArray<{ readonly path: ReadonlyArray<PropertyKey>; readonly message: string }>,
): ValidationIssue[] {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)',
    message: issue.message,
  }));
}
