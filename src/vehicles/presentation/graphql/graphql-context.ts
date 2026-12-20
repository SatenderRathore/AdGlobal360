import type { GraphqlLoaders } from './loaders.js';

/** What every resolver can read from the per-request GraphQL context. */
export interface GraphqlContext {
  readonly req: {
    readonly id?: unknown;
    readonly headers: Record<string, string | string[] | undefined>;
  };
  readonly requestId: string | undefined;
  readonly loaders: GraphqlLoaders;
}
