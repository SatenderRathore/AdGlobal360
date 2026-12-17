import { AppError, type ValidationIssue } from './app-error.js';

/** Configuration is invalid. Raised before the application starts; the process exits with code 1. */
export class ConfigValidationError extends AppError {
  readonly code = 'CONFIG_INVALID';
  readonly retryable = false;
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[]) {
    super(
      `Invalid configuration:\n${issues.map((i) => `  - ${i.path}: ${i.message}`).join('\n')}`,
      { issues },
    );
    this.issues = issues;
  }
}
