/**
 * Runs `fn` and returns the error it throws, so assertions run unconditionally.
 * Fails the test if nothing is thrown or an error of another type is thrown.
 */
export function catchError<E extends Error>(
  fn: () => unknown,
  type: abstract new (...args: never[]) => E,
): E {
  try {
    fn();
  } catch (error) {
    if (error instanceof type) return error;
    throw error;
  }
  throw new Error(`expected ${type.name} to be thrown`);
}

/** Async counterpart of `catchError`: awaits the promise and returns its rejection. */
export async function catchRejection<E extends Error>(
  promise: Promise<unknown>,
  type: abstract new (...args: never[]) => E,
): Promise<E> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof type) return error;
    throw error;
  }
  throw new Error(`expected ${type.name} to be thrown`);
}
