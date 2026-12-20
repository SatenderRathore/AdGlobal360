import { GraphQLError } from 'graphql';
import { InvalidInputError, PersistenceError } from '../../../../../src/common/errors/index.js';
import { graphqlObservabilityPlugin } from '../../../../../src/vehicles/presentation/graphql/graphql-observability.plugin.js';

function setup() {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const plugin = graphqlObservabilityPlugin(logger);
  const start = async (request: Record<string, unknown> = {}) =>
    (await plugin.requestDidStart?.({
      request: { operationName: 'Initial' },
      ...request,
    } as never)) as {
      didEncounterErrors: (r: unknown) => Promise<void>;
      willSendResponse: (r: unknown) => Promise<void>;
    };
  return { logger, start };
}

const wrap = (original: unknown) =>
  new GraphQLError('x', { originalError: original as Error, path: ['makes'] });

describe('graphqlObservabilityPlugin', () => {
  describe('didEncounterErrors', () => {
    it('logs caller mistakes as warnings without a stack', async () => {
      const { logger, start } = setup();
      const hooks = await start();
      await hooks.didEncounterErrors({ errors: [wrap(new InvalidInputError('first is wrong'))] });
      expect(logger.warn).toHaveBeenCalledWith(
        { event: 'graphql.client_error', code: 'BAD_USER_INPUT', path: ['makes'] },
        'first is wrong',
      );
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('logs the real cause of unexpected errors at error level', async () => {
      const { logger, start } = setup();
      const hooks = await start();
      const persistence = new PersistenceError('down', true);
      const bug = new TypeError('boom');
      await hooks.didEncounterErrors({ errors: [wrap(persistence), wrap(bug)] });
      expect(logger.error).toHaveBeenCalledTimes(2);
      expect(logger.error).toHaveBeenNthCalledWith(
        1,
        { event: 'graphql.error', path: ['makes'], err: persistence.toLog() },
        'GraphQL resolver failed',
      );
      expect(logger.error).toHaveBeenNthCalledWith(
        2,
        { event: 'graphql.error', path: ['makes'], err: bug },
        'GraphQL resolver failed',
      );
    });

    it('does not log syntax and validation errors as server errors', async () => {
      const { logger, start } = setup();
      const hooks = await start();
      await hooks.didEncounterErrors({ errors: [new GraphQLError('Cannot query field')] });
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('willSendResponse', () => {
    const response = (errors?: Array<Record<string, unknown>>) => ({
      body: { kind: 'single', singleResult: { data: null, ...(errors ? { errors } : {}) } },
    });

    it('stamps the request id on every error and logs one request line', async () => {
      const { logger, start } = setup();
      const hooks = await start();
      const res = response([
        { message: 'a', extensions: { code: 'BAD_USER_INPUT' } },
        { message: 'b' },
      ]);
      await hooks.willSendResponse({
        response: res,
        contextValue: { requestId: 'req-1' },
        operationName: 'Makes',
        operation: { operation: 'query' },
      });
      expect(res.body.singleResult).toMatchObject({
        errors: [
          { message: 'a', extensions: { code: 'BAD_USER_INPUT', requestId: 'req-1' } },
          { message: 'b', extensions: { requestId: 'req-1' } },
        ],
      });
      expect(logger.info).toHaveBeenCalledWith(
        {
          event: 'graphql.request',
          operationName: 'Makes',
          operationType: 'query',
          durationMs: expect.any(Number),
          errorCount: 2,
        },
        'GraphQL request',
      );
    });

    it('leaves errors alone when there is no request id, and logs a clean request', async () => {
      const { logger, start } = setup();
      const hooks = await start();
      const res = response([{ message: 'a', extensions: { code: 'X' } }]);
      await hooks.willSendResponse({ response: res, contextValue: {} });
      expect(res.body.singleResult).toMatchObject({
        errors: [{ message: 'a', extensions: { code: 'X' } }],
      });
      expect(
        (res.body.singleResult.errors?.[0] as { extensions: object }).extensions,
      ).not.toHaveProperty('requestId');
      await hooks.willSendResponse({ response: response(), contextValue: { requestId: 'r' } });
      expect(logger.info).toHaveBeenLastCalledWith(
        expect.objectContaining({
          operationName: 'Initial',
          operationType: null,
          errorCount: 0,
        }),
        'GraphQL request',
      );
    });

    it('falls back to a null operation name', async () => {
      const { logger, start } = setup();
      const hooks = await start({ request: {} });
      await hooks.willSendResponse({ response: response(), contextValue: undefined });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ operationName: null }),
        'GraphQL request',
      );
    });

    it('handles incremental (non-single) responses without touching them', async () => {
      const { logger, start } = setup();
      const hooks = await start();
      await hooks.willSendResponse({
        response: { body: { kind: 'incremental' } },
        contextValue: {},
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ errorCount: 0 }),
        'GraphQL request',
      );
    });
  });
});
