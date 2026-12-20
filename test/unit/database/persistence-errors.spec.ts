import { IngestionLockLostError, PersistenceError } from '../../../src/common/errors/index.js';
import { findSqlState, toPersistenceError } from '../../../src/database/persistence-errors.js';
import { Prisma } from '../../../src/generated/prisma/client.js';

/** Builds the errors Prisma 7 + @prisma/adapter-pg actually throw (shapes probed for real). */
function prismaError(code: string, message: string, cause?: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError(`\nInvalid invocation:\n\n${message}`, {
    code,
    clientVersion: '7.10.1',
    meta: cause === undefined ? {} : { driverAdapterError: { name: 'DriverAdapterError', cause } },
  });
}

describe('toPersistenceError', () => {
  it.each([
    [
      'unreachable (model query)',
      prismaError('P1001', "Can't reach database server", { kind: 'DatabaseNotReachable' }),
    ],
    [
      'unreachable (raw query)',
      prismaError('P2010', 'Raw query failed', { kind: 'DatabaseNotReachable' }),
    ],
    [
      'connection closed (raw query)',
      prismaError('P2010', 'Raw query failed', { kind: 'ConnectionClosed' }),
    ],
    [
      'write conflict',
      prismaError('P2034', 'Write conflict', {
        kind: 'TransactionWriteConflict',
        originalCode: '40001',
      }),
    ],
    [
      'server shutting down',
      prismaError('P2010', 'Raw query failed', { kind: 'postgres', code: '57P01' }),
    ],
    [
      'connection exception class',
      prismaError('P2010', 'Raw query failed', { kind: 'postgres', code: '08006' }),
    ],
    ['pool connect timeout', new Error('Connection terminated due to connection timeout')],
    ['connection dropped', new Error('Connection terminated unexpectedly')],
  ])('marks %s as retryable', (_label, error) => {
    const mapped = toPersistenceError(error, 'commitSnapshot');
    expect(mapped).toBeInstanceOf(PersistenceError);
    expect(mapped.retryable).toBe(true);
    expect(mapped.cause).toBe(error);
  });

  it.each([
    [
      'unique violation',
      prismaError('P2002', 'Unique constraint failed', {
        kind: 'UniqueConstraintViolation',
        originalCode: '23505',
      }),
    ],
    [
      'foreign key violation',
      prismaError('P2010', 'Raw query failed', {
        kind: 'ForeignKeyConstraintViolation',
        originalCode: '23503',
      }),
    ],
    [
      'invalid input',
      prismaError('P2010', 'Raw query failed', {
        kind: 'InvalidInputValue',
        originalCode: '22P02',
      }),
    ],
    ['syntax error', prismaError('P2010', 'Raw query failed', { kind: 'postgres', code: '42601' })],
    ['unknown error', new Error('something else')],
    ['a non-error value', 'boom'],
  ])('marks %s as not retryable', (_label, error) => {
    expect(toPersistenceError(error, 'commitSnapshot').retryable).toBe(false);
  });

  it('logs the operation, Prisma code, adapter kind and SQLSTATE, with a one-line message', () => {
    const error = prismaError('P2010', 'Raw query failed. Code: `23503`. Message: `fk`', {
      kind: 'ForeignKeyConstraintViolation',
      originalCode: '23503',
    });
    expect(toPersistenceError(error, 'commitSnapshot').toLog()).toEqual({
      name: 'PersistenceError',
      code: 'PERSISTENCE_ERROR',
      message:
        'Database operation "commitSnapshot" failed: Raw query failed. Code: `23503`. Message: `fk`',
      retryable: false,
      operation: 'commitSnapshot',
      prismaCode: 'P2010',
      adapterKind: 'ForeignKeyConstraintViolation',
      sqlState: '23503',
    });
  });

  it('passes AppErrors through untouched', () => {
    const lockLost = new IngestionLockLostError('run-1', 'FAILED');
    expect(toPersistenceError(lockLost, 'commitSnapshot')).toBe(lockLost);
  });

  it('describes errors with an empty message and non-Error values', () => {
    expect(toPersistenceError(new Error(''), 'x').message).toBe(
      'Database operation "x" failed: unknown error',
    );
    expect(toPersistenceError('boom', 'x').message).toBe('Database operation "x" failed: boom');
  });
});

describe('findSqlState', () => {
  it('reads it from a raw node-postgres error', () => {
    expect(findSqlState(Object.assign(new Error('x'), { code: '23505' }))).toBe('23505');
  });

  it('reads it from a driver-adapter cause', () => {
    expect(findSqlState({ cause: { originalCode: '40P01' } })).toBe('40P01');
  });

  it("ignores Prisma's own codes and non-SQLSTATE values", () => {
    expect(findSqlState({ code: 'P2010' })).toBeUndefined();
    expect(findSqlState({ code: 'ECONNREFUSED' })).toBeUndefined();
    expect(findSqlState(null)).toBeUndefined();
  });
});

describe('IngestionLockLostError', () => {
  it('says why the run lost its lock', () => {
    expect(new IngestionLockLostError('r1', 'FAILED').message).toBe(
      'Ingestion run r1 is FAILED, no longer RUNNING',
    );
    expect(new IngestionLockLostError('r1', null).message).toBe('Ingestion run r1 does not exist');
    expect(new IngestionLockLostError('r1', null)).toMatchObject({
      code: 'INGESTION_LOCK_LOST',
      retryable: false,
    });
  });
});
