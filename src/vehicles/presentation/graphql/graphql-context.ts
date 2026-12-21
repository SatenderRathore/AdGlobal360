import type { GraphqlLoaders } from './loaders.js';

export interface GraphqlContext {
  readonly req: {
    readonly id?: unknown;
    readonly headers: Record<string, string | string[] | undefined>;
  };
  readonly requestId: string | undefined;
  readonly loaders: GraphqlLoaders;
}
