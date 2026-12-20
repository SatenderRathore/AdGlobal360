import { AppError, PersistenceError } from '../common/errors/index.js';

/**
 * Prisma error codes a repeat can fix: the database or the pool was unavailable, a connection
 * dropped, or the transaction lost a write-conflict / deadlock race.
 * https://www.prisma.io/docs/orm/reference/error-reference
 */
const RETRYABLE_PRISMA_CODES = new Set([
  'P1001', // can't reach database server
  'P1002', // database server timed out
  'P1008', // operations timed out
  'P1017', // server closed the connection
  'P2024', // timed out fetching a connection from the pool
  'P2034', // write conflict or deadlock: retry the transaction
  'P2037', // too many database connections
]);

/**
 * Driver-adapter error kinds with the same meaning. Raw queries report every failure as the
 * generic P2010 ("Raw query failed"), so for them this `kind` is the only signal.
 */
const RETRYABLE_ADAPTER_KINDS = new Set([
  'DatabaseNotReachable',
  'ConnectionClosed',
  'SocketTimeout',
  'TooManyConnections',
  'TransactionWriteConflict',
]);

/** SQLSTATEs with the same meaning: connection exceptions (class 08), serialization failure,
 *  deadlock, too many connections, and the server shutting down or starting up. */
const RETRYABLE_SQLSTATE = /^(08...|40001|40P01|53300|57P01|57P02|57P03)$/;

/**
 * node-postgres raises these as plain `Error`s with no code (for example when the connect
 * timeout expires), and they reach us without Prisma's error mapping. Matched by message, which
 * node-postgres has kept stable for years; tests pin the exact strings.
 */
const PG_CONNECTION_FAILURE = /^(Connection terminated|timeout exceeded when trying to connect)/;

const SQLSTATE = /^[0-9A-Z]{5}$/;

/**
 * Turns whatever the database layer threw into an `AppError`. `AppError`s pass through untouched
 * (for example `IngestionLockLostError` thrown inside a transaction).
 */
export function toPersistenceError(error: unknown, operation: string): AppError {
  if (error instanceof AppError) return error;
  const prismaCode = stringField(error, 'code');
  const adapterKind = stringField(path(error, 'meta', 'driverAdapterError', 'cause'), 'kind');
  const sqlState = findSqlState(error);
  const retryable =
    (prismaCode !== undefined && RETRYABLE_PRISMA_CODES.has(prismaCode)) ||
    (adapterKind !== undefined && RETRYABLE_ADAPTER_KINDS.has(adapterKind)) ||
    (sqlState !== undefined && RETRYABLE_SQLSTATE.test(sqlState)) ||
    (error instanceof Error &&
      prismaCode === undefined &&
      PG_CONNECTION_FAILURE.test(error.message));
  const reason = error instanceof Error ? lastLine(error.message) : String(error);
  return new PersistenceError(
    `Database operation "${operation}" failed: ${reason}`,
    retryable,
    {
      operation,
      ...(prismaCode === undefined ? {} : { prismaCode }),
      ...(adapterKind === undefined ? {} : { adapterKind }),
      ...(sqlState === undefined ? {} : { sqlState }),
    },
    { cause: error },
  );
}

/**
 * The Postgres SQLSTATE, wherever this error carries it: on a raw `pg` error (`code`), or inside
 * Prisma's driver-adapter metadata (`meta.driverAdapterError.cause.originalCode`).
 */
export function findSqlState(error: unknown): string | undefined {
  const candidates = [
    stringField(error, 'code'),
    stringField(path(error, 'meta', 'driverAdapterError', 'cause'), 'originalCode'),
    stringField(path(error, 'meta', 'driverAdapterError', 'cause'), 'code'),
    stringField(path(error, 'cause'), 'originalCode'),
    stringField(path(error, 'cause'), 'code'),
  ];
  // Prisma's own codes (P2002, ...) look like SQLSTATEs; this service runs no PL/pgSQL, so a
  // leading P always means Prisma.
  return candidates.find(
    (value) => value !== undefined && SQLSTATE.test(value) && !value.startsWith('P'),
  );
}

function path(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function stringField(value: unknown, key: string): string | undefined {
  const field = path(value, key);
  return typeof field === 'string' ? field : undefined;
}

/** Prisma messages start with the call site ("Invalid `prisma.x()` invocation:") and end with
 *  the actual problem, so the last line is the informative one. */
function lastLine(message: string): string {
  const line = message.trim().split('\n').at(-1)?.trim();
  return line === undefined || line === '' ? 'unknown error' : line;
}
