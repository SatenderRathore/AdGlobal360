import type { ApolloServerPlugin, GraphQLRequestContext } from '@apollo/server';
import { GraphQLError } from 'graphql';
import { AppError, CLIENT_SAFE_ERROR_CODES } from '../../../common/errors/index.js';
import { unwrapError } from '../../../common/graphql/format-error.js';
import type { GraphqlContext } from './graphql-context.js';

export interface GraphqlLogger {
  info(details: Record<string, unknown>, message: string): void;
  warn(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
}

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
              logger.warn(
                { event: 'graphql.client_error', code: cause.code, path: error.path },
                cause.message,
              );
            } else if (!(cause instanceof GraphQLError)) {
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
