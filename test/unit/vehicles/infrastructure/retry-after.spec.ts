import { parseRetryAfter } from '../../../../src/vehicles/infrastructure/http/retry-after.js';

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-12-17T12:00:00Z');

  it.each([
    ['120', 120_000],
    ['0', 0],
    [' 3 ', 3_000],
  ])('reads delay-seconds %j', (value, expected) => {
    expect(parseRetryAfter(value, now)).toBe(expected);
  });

  it('reads an HTTP-date as the time remaining', () => {
    expect(parseRetryAfter('Thu, 17 Dec 2026 12:00:30 GMT', now)).toBe(30_000);
  });

  it('treats an HTTP-date in the past as "retry now"', () => {
    expect(parseRetryAfter('Thu, 17 Dec 2026 11:00:00 GMT', now)).toBe(0);
  });

  it.each([null, '', '   ', 'soon', '-5', '1.5', 'Notaday, 99 Foo 2026'])(
    'ignores the invalid value %j',
    (value) => {
      expect(parseRetryAfter(value, now)).toBeUndefined();
    },
  );

  it('defaults to the current time', () => {
    const inOneMinute = new Date(Date.now() + 60_000).toUTCString();
    expect(parseRetryAfter(inOneMinute)).toBeGreaterThan(55_000);
  });
});
