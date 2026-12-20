import { GraphQLError, type GraphQLFormattedError } from 'graphql';
import { AppError, CLIENT_SAFE_ERROR_CODES } from '../errors/index.js';

export const INTERNAL_ERROR_MESSAGE = 'Internal server error';

/** Codes GraphQL/Apollo raise for problems with the request itself; their messages are safe. */
const REQUEST_ERROR_CODES: ReadonlySet<string> = new Set([
  'GRAPHQL_PARSE_FAILED',
  'GRAPHQL_VALIDATION_FAILED',
  'BAD_USER_INPUT',
  'BAD_REQUEST',
  'OPERATION_RESOLUTION_FAILURE',
  'PERSISTED_QUERY_NOT_FOUND',
  'PERSISTED_QUERY_NOT_SUPPORTED',
]);

/** The error the resolver actually threw, or the error itself when GraphQL raised it. */
export function unwrapError(error: unknown): unknown {
  return error instanceof GraphQLError ? (error.originalError ?? error) : error;
}

/**
 * Decides what a client may see of an error (ROADMAP §5.3, §7):
 * - our own client-facing errors (`BAD_USER_INPUT`, `UNAUTHENTICATED`, ...) keep message and code;
 * - problems with the request (syntax, validation, variable coercion) keep their message;
 * - everything else, including every `PersistenceError`, a bug or a driver message, becomes a
 *   generic `INTERNAL_SERVER_ERROR`. Stack traces and extension details never leave the server.
 */
export function formatGraphqlError(
  formatted: GraphQLFormattedError,
  error: unknown,
): GraphQLFormattedError {
  const original = unwrapError(error);
  const base = { locations: formatted.locations, path: formatted.path };

  if (original instanceof AppError && CLIENT_SAFE_ERROR_CODES.has(original.code)) {
    return { ...base, message: original.message, extensions: { code: original.code } };
  }
  const code = formatted.extensions?.['code'];
  if (
    original instanceof GraphQLError &&
    typeof code === 'string' &&
    REQUEST_ERROR_CODES.has(code)
  ) {
    return { ...base, message: formatted.message, extensions: { code } };
  }
  return {
    ...base,
    message: INTERNAL_ERROR_MESSAGE,
    extensions: { code: 'INTERNAL_SERVER_ERROR' },
  };
}
