import { InvalidInputError } from '../../common/errors/index.js';

export function encodeCursor(makeId: number): string {
  return Buffer.from(String(makeId), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): number {
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  if (/^\d{1,9}$/.test(text) && encodeCursor(Number(text)) === cursor) return Number(text);
  throw new InvalidInputError('Invalid cursor', { argument: 'after' });
}
