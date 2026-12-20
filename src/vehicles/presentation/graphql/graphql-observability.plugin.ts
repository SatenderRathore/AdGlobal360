import type { ApolloServerPlugin, GraphQLRequestContext } from '@apollo/server';
import { GraphQLError } from 'graphql';
import { AppError, CLIENT_SAFE_ERROR_CODES } from '../../../common/errors/index.js';
import { unwrapError } from '../../../common/graphql/format-error.js';
import type { GraphqlContext } from './graphql-context.js';

/** The pino methods the plugin uses; nestjs-pino's `PinoLogger` fits. */
export interface GraphqlLogger {
  info(details: Record<string, unknown>, message: string): void;
  warn(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
}

/**
 * One `graphql.request` log line per operation, the real cause of every error in the server log
 * (clients only see the masked version), and the request id in every error's `extensions` so a
 * client report can be matched to those lines.
 */
export function graphqlObservabilityPlugin(
  logger: GraphqlLogger,
): ApolloServerPlugin<GraphqlContext> {
  return {
    requestDidStart(initial: GraphQLRequestContext<GraphqlContext>) {
      const startedAt = performance.now();
      return Promise.resolve({
        didEncounterErrors(request) {
          for (const error of request.errors) {
            const cause = unwrapError(error);
            if (cause instanceof AppError && CLIENT_SAFE_ERROR_CODES.has(cause.code)) {
              // The caller's mistake or a policy decision (bad input, no key): not a server fault.
              logger.warn(
                { event: 'graphql.client_error', code: cause.code, path: error.path },
                cause.message,
              );
            } else if (!(cause instanceof GraphQLError)) {
              // A resolver threw something we did not plan for (or the database failed). Syntax
              // and validation errors are GraphQLErrors themselves and only count in the request log.
              logger.error(
                {
                  event: 'graphql.error',
                  path: error.path,
                  err: cause instanceof AppError ? cause.toLog() : cause,
                },
                'GraphQL resolver failed',
              );
            }
          }
          return Promise.resolve();
        },
        willSendResponse(request) {
          const { body } = request.response;
          let errorCount = 0;
          if (body.kind === 'single') {
            const { errors } = body.singleResult;
            errorCount = errors?.length ?? 0;
            const requestId = request.contextValue?.requestId;
            if (errors !== undefined && requestId !== undefined) {
              body.singleResult.errors = errors.map((error) => ({
                ...error,
                extensions: { ...error.extensions, requestId },
              }));
            }
          }
          logger.info(
            {
              event: 'graphql.request',
              operationName: request.operationName ?? initial.request.operationName ?? null,
              operationType: request.operation?.operation ?? null,
              durationMs: Math.round(performance.now() - startedAt),
              errorCount,
            },
            'GraphQL request',
          );
          return Promise.resolve();
        },
      });
    },
  };
}
