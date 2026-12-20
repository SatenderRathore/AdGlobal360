import { Catch, type ExceptionFilter } from '@nestjs/common';

/**
 * Nest's default handler for resolver errors writes a stack trace to the log for every thrown
 * error, bad input included, and Apollo then reports it again. This filter lets the error reach
 * Apollo untouched; `graphqlObservabilityPlugin` is the one place that logs it (at the right
 * level), and `formatGraphqlError` decides what the client sees.
 */
@Catch()
export class RethrowExceptionFilter implements ExceptionFilter {
  catch(exception: unknown): never {
    throw exception;
  }
}
