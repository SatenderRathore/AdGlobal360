import type { ExecutionContext } from '@nestjs/common';
import { UnauthenticatedError } from '../../../../../src/common/errors/index.js';
import {
  AdminApiKeyGuard,
  apiKeyMatches,
} from '../../../../../src/vehicles/presentation/graphql/admin-api-key.guard.js';

const KEY = 'correct-horse-battery-staple';

/** A GraphQL execution context: args are [root, args, context, info]. */
const context = (headers: Record<string, string | string[] | undefined>) =>
  ({
    getType: () => 'graphql',
    getClass: () => AdminApiKeyGuard,
    getHandler: () => () => undefined,
    getArgs: () => [{}, {}, { req: { headers } }, {}],
  }) as unknown as ExecutionContext;

const guard = (apiKey: string | undefined) => new AdminApiKeyGuard({ admin: { apiKey } } as never);

describe('AdminApiKeyGuard', () => {
  it('accepts the configured key', () => {
    expect(guard(KEY).canActivate(context({ 'x-api-key': KEY }))).toBe(true);
  });

  it('uses the first value of a repeated header', () => {
    expect(guard(KEY).canActivate(context({ 'x-api-key': [KEY, 'other'] }))).toBe(true);
    expect(() => guard(KEY).canActivate(context({ 'x-api-key': ['other', KEY] }))).toThrow(
      UnauthenticatedError,
    );
  });

  it.each([
    ['a wrong key', { 'x-api-key': 'nope' }],
    ['a key that only shares a prefix', { 'x-api-key': KEY.slice(0, -1) }],
    ['a longer key', { 'x-api-key': `${KEY}!` }],
    ['an empty key', { 'x-api-key': '' }],
    ['no header', {}],
  ])('rejects %s', (_name, headers) => {
    expect(() => guard(KEY).canActivate(context(headers))).toThrow(UnauthenticatedError);
  });

  it('fails closed when no key is configured, even for an empty header', () => {
    expect(() => guard(undefined).canActivate(context({ 'x-api-key': '' }))).toThrow(
      UnauthenticatedError,
    );
    expect(() => guard(undefined).canActivate(context({}))).toThrow(UnauthenticatedError);
  });

  it('compares in constant time over equal-length digests', () => {
    expect(apiKeyMatches('a', 'a')).toBe(true);
    expect(apiKeyMatches('a', 'b')).toBe(false);
    expect(apiKeyMatches('short', 'a much longer value')).toBe(false);
  });
});
