import { GraphQLError, type GraphQLFormattedError } from 'graphql';
import { AppError, CLIENT_SAFE_ERROR_CODES } from '../errors/index.js';

export const INTERNAL_ERROR_MESSAGE = 'Internal server error';

const REQUEST_ERROR_CODES: ReadonlySet<string> = new Set([
  'GRAPHQL_PARSE_FAILED',
  'GRAPHQL_VALIDATION_FAILED',
  'BAD_USER_INPUT',
  'BAD_REQUEST',
  'OPERATION_RESOLUTION_FAILURE',
  'PERSISTED_QUERY_NOT_FOUND',
  'PERSISTED_QUERY_NOT_SUPPORTED',
]);

export function unwrapError(error: unknown): unknown {
  return error instanceof GraphQLError ? (error.originalError ?? error) : error;
}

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
