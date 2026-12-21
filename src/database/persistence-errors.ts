import { AppError, PersistenceError } from '../common/errors/index.js';

const RETRYABLE_PRISMA_CODES = new Set([
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  'P2024',
  'P2034',
  'P2037',
]);

const RETRYABLE_ADAPTER_KINDS = new Set([
  'DatabaseNotReachable',
  'ConnectionClosed',
  'SocketTimeout',
  'TooManyConnections',
  'TransactionWriteConflict',
]);

const RETRYABLE_SQLSTATE = /^(08...|40001|40P01|53300|57P01|57P02|57P03)$/;

const PG_CONNECTION_FAILURE = /^(Connection terminated|timeout exceeded when trying to connect)/;

const SQLSTATE = /^[0-9A-Z]{5}$/;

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

export function findSqlState(error: unknown): string | undefined {
  const candidates = [
    stringField(error, 'code'),
    stringField(path(error, 'meta', 'driverAdapterError', 'cause'), 'originalCode'),
    stringField(path(error, 'meta', 'driverAdapterError', 'cause'), 'code'),
    stringField(path(error, 'cause'), 'originalCode'),
    stringField(path(error, 'cause'), 'code'),
  ];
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

function lastLine(message: string): string {
  const line = message.trim().split('\n').at(-1)?.trim();
  return line === undefined || line === '' ? 'unknown error' : line;
}
