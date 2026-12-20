import { InvalidInputError } from '../../../../src/common/errors/index.js';
import { decodeCursor, encodeCursor } from '../../../../src/vehicles/application/cursor.js';

describe('cursor', () => {
  it('round-trips ids and is opaque base64url', () => {
    expect(encodeCursor(440)).toBe('NDQw');
    expect(decodeCursor('NDQw')).toBe(440);
    for (const id of [1, 9, 12_345, 999_999_999]) expect(decodeCursor(encodeCursor(id))).toBe(id);
  });

  it.each([
    ['', 'empty'],
    ['!!!', 'not base64'],
    ['YWJj', 'decodes to text, not a number'],
    [Buffer.from('1e3').toString('base64url'), 'exponent notation'],
    [Buffer.from(' 7').toString('base64url'), 'padded number'],
    [Buffer.from('-5').toString('base64url'), 'negative'],
    [Buffer.from('1234567890').toString('base64url'), 'larger than an int4'],
    ['NDQw=', 'non-canonical base64'],
  ])('rejects %j (%s)', (cursor) => {
    expect(() => decodeCursor(cursor)).toThrow(InvalidInputError);
  });
});
