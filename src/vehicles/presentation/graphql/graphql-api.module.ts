import { ApolloDriver, type ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { PinoLogger } from 'nestjs-pino';
import { depthLimitRule } from '../../../common/graphql/depth-limit.js';
import { formatGraphqlError } from '../../../common/graphql/format-error.js';
import { AppConfigService } from '../../../config/index.js';
import { VEHICLE_READ, type VehicleReadPort } from '../../domain/index.js';
import { VehiclesModule } from '../../vehicles.module.js';
import { AdminApiKeyGuard } from './admin-api-key.guard.js';
import { graphqlObservabilityPlugin } from './graphql-observability.plugin.js';
import { IngestionResolver } from './ingestion.resolver.js';
import { createLoaders } from './loaders.js';
import { MakesResolver } from './makes.resolver.js';
import type { GraphqlContext } from './graphql-context.js';

/** Every resolver of the API; also what `npm run schema:generate` builds the SDL from. */
export const GRAPHQL_RESOLVERS = [MakesResolver, IngestionResolver];

/** Shared by the running server and the SDL generator, so `schema.gql` is exactly what is served. */
export const SCHEMA_OPTIONS = { sortSchema: true } as const;

/**
 * The single `POST /graphql` endpoint (ROADMAP §5): code-first schema built in memory, Apollo
 * Server 5 on the Nest Express adapter. Introspection and the GraphiQL page follow configuration;
 * CSRF prevention stays on and HTTP request batching stays off (Apollo's defaults).
 */
@Module({
  imports: [
    VehiclesModule,
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [VehiclesModule],
      inject: [AppConfigService, VEHICLE_READ, PinoLogger],
      useFactory: (config: AppConfigService, reader: VehicleReadPort, logger: PinoLogger) => {
        logger.setContext('GraphQL');
        return {
          path: '/graphql',
          autoSchemaFile: true,
          ...SCHEMA_OPTIONS,
          introspection: config.graphql.introspection,
          graphiql: config.graphql.playground,
          csrfPrevention: true,
          includeStacktraceInErrorResponses: false,
          validationRules: [depthLimitRule()],
          formatError: formatGraphqlError,
          plugins: [graphqlObservabilityPlugin(logger)],
          // Loaders are built per request, here, rather than as REQUEST-scoped providers:
          // request scope would propagate up the dependency tree and slow every resolver.
          context: ({ req }: { req: GraphqlContext['req'] }): GraphqlContext => ({
            req,
            requestId: typeof req.id === 'string' ? req.id : undefined,
            loaders: createLoaders(reader),
          }),
        };
      },
    }),
  ],
  providers: [MakesResolver, IngestionResolver, AdminApiKeyGuard],
})
export class GraphqlApiModule {}
