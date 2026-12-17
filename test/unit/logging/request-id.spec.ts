import type { IncomingMessage, ServerResponse } from 'node:http';
import { genReqId, REQUEST_ID_HEADER, resolveRequestId } from '../../../src/logging/request-id.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('resolveRequestId', () => {
  it.each(['abc-123', 'trace.id_1:span', 'A'.repeat(128)])(
    'reuses a safe incoming id (%s)',
    (id) => {
      expect(resolveRequestId(id)).toBe(id);
    },
  );

  it('uses the first value when the header is repeated', () => {
    expect(resolveRequestId(['first-id', 'second-id'])).toBe('first-id');
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['spaces', 'has spaces'],
    ['a newline (log injection)', 'id\n{"level":"fatal"}'],
    ['too long', 'A'.repeat(129)],
    ['an empty array', []],
  ])('mints a UUID when the incoming id is %s', (_label, incoming) => {
    expect(resolveRequestId(incoming)).toMatch(UUID);
  });
});

describe('genReqId', () => {
  it('echoes the resolved id in the response header', () => {
    const setHeader = vi.fn<(name: string, value: string) => void>();
    const req = { headers: { [REQUEST_ID_HEADER]: 'abc-123' } } as unknown as IncomingMessage;
    const res = { setHeader } as unknown as ServerResponse;
    expect(genReqId(req, res)).toBe('abc-123');
    expect(setHeader).toHaveBeenCalledWith(REQUEST_ID_HEADER, 'abc-123');
  });
});
