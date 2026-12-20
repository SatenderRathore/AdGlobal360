import { createHash, timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { UnauthenticatedError } from '../../../common/errors/index.js';
import { AppConfigService } from '../../../config/index.js';
import type { GraphqlContext } from './graphql-context.js';

export const API_KEY_HEADER = 'x-api-key';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Constant-time comparison: hashing first makes both sides the same length. */
export function apiKeyMatches(expected: string, presented: string): boolean {
  return timingSafeEqual(digest(expected), digest(presented));
}

/**
 * Protects admin operations with the `x-api-key` header. Fails closed: with no `ADMIN_API_KEY`
 * configured, nobody is authenticated (an unset key must never mean "open").
 */
@Injectable()
export class AdminApiKeyGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.admin.apiKey;
    const { req } = GqlExecutionContext.create(context).getContext<GraphqlContext>();
    const header = req.headers[API_KEY_HEADER];
    const presented = Array.isArray(header) ? header[0] : header;
    if (expected === undefined || presented === undefined || !apiKeyMatches(expected, presented)) {
      throw new UnauthenticatedError();
    }
    return true;
  }
}
