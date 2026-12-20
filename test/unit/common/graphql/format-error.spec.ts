import { GraphQLError } from 'graphql';
import {
  InvalidInputError,
  NetworkError,
  PersistenceError,
  UnauthenticatedError,
} from '../../../../src/common/errors/index.js';
import {
  formatGraphqlError,
  INTERNAL_ERROR_MESSAGE,
  unwrapError,
} from '../../../../src/common/graphql/format-error.js';

const location = [{ line: 1, column: 3 }];
const wrap = (original: unknown, extensions: Record<string, unknown> = {}) =>
  new GraphQLError('wrapped', { originalError: original as Error, extensions });
const formatted = (
  error: GraphQLError,
  extensions: Record<string, unknown> = error.extensions,
) => ({
  message: error.message,
  locations: location,
  path: ['makes'],
  extensions: { ...extensions, stacktrace: ['at secret (file.ts:1)'] },
});

describe('formatGraphqlError', () => {
  it.each([new InvalidInputError('first is wrong'), new UnauthenticatedError()])(
    'keeps client-facing errors: %s',
    (original) => {
      const error = wrap(original);
      expect(formatGraphqlError(formatted(error), error)).toEqual({
        message: original.message,
        locations: location,
        path: ['makes'],
        extensions: { code: original.code },
      });
    },
  );

  it('also understands the unwrapped original error Apollo passes to formatError', () => {
    const original = new InvalidInputError('bad');
    const result = formatGraphqlError(formatted(wrap(original)), original);
    expect(result.extensions).toEqual({ code: 'BAD_USER_INPUT' });
  });

  it.each(['GRAPHQL_VALIDATION_FAILED', 'GRAPHQL_PARSE_FAILED', 'BAD_USER_INPUT'])(
    'keeps request problems raised by GraphQL itself (%s) but not their stack',
    (code) => {
      const error = new GraphQLError('Cannot query field "x"', { extensions: { code } });
      const result = formatGraphqlError(formatted(error), error);
      expect(result).toEqual({
        message: 'Cannot query field "x"',
        locations: location,
        path: ['makes'],
        extensions: { code },
      });
    },
  );

  it.each([
    ['a persistence error', new PersistenceError('connect ECONNREFUSED 10.0.0.5', true)],
    ['a network error', new NetworkError('connection', 'socket hang up')],
    ['a plain bug', new TypeError('x is not a function')],
    ['a non-error throw', 'oops'],
  ])('masks %s', (_name, original) => {
    const error = wrap(original);
    const result = formatGraphqlError(formatted(error, { code: 'INTERNAL_SERVER_ERROR' }), error);
    expect(result).toEqual({
      message: INTERNAL_ERROR_MESSAGE,
      locations: location,
      path: ['makes'],
      extensions: { code: 'INTERNAL_SERVER_ERROR' },
    });
  });

  it('masks a resolver-thrown GraphQLError that claims an unknown code', () => {
    const error = new GraphQLError('leaky detail', { extensions: { code: 'SOMETHING_ELSE' } });
    expect(formatGraphqlError(formatted(error), error).message).toBe(INTERNAL_ERROR_MESSAGE);
  });

  it('does not trust a safe-looking code on a wrapped non-GraphQL error', () => {
    const error = wrap(new Error('db password is hunter2'), { code: 'BAD_USER_INPUT' });
    const result = formatGraphqlError(formatted(error), error);
    expect(result.message).toBe(INTERNAL_ERROR_MESSAGE);
    expect(JSON.stringify(result)).not.toContain('hunter2');
  });
});

describe('unwrapError', () => {
  it('returns the original error, or the error itself', () => {
    const original = new Error('x');
    expect(unwrapError(wrap(original))).toBe(original);
    const plain = new GraphQLError('y');
    expect(unwrapError(plain)).toBe(plain);
    expect(unwrapError('z')).toBe('z');
  });
});
