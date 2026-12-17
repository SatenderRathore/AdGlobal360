/**
 * Errors as values. The ingestion fan-out runs ~12.5k independent operations: each
 * returns a Result instead of throwing, so one failure can never reject the whole batch
 * and the caller decides policy (threshold, circuit breaker) from the collected outcomes.
 */
export type Result<T, E = Error> = Ok<T> | Err<E>;

export interface Ok<T> {
  readonly ok: true;
  readonly value: T;
}

export interface Err<E> {
  readonly ok: false;
  readonly error: E;
}

export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });
export const err = <E>(error: E): Err<E> => ({ ok: false, error });
