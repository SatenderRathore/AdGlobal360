import { InvalidInputError } from '../../common/errors/index.js';

/** Cursors are opaque to clients: base64url of the last `makeId` on the page. */
export function encodeCursor(makeId: number): string {
  return Buffer.from(String(makeId), 'utf8').toString('base64url');
}

/** Throws `InvalidInputError` for anything `encodeCursor` could not have produced. */
export function decodeCursor(cursor: string): number {
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  // Round-trip check rejects junk that happens to decode, and values like "1e3" or " 7".
  if (/^\d{1,9}$/.test(text) && encodeCursor(Number(text)) === cursor) return Number(text);
  throw new InvalidInputError('Invalid cursor', { argument: 'after' });
}
