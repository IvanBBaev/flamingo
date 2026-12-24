import { PullError } from '../pull/errors.ts';

export type StoreErrorCode =
  /** No model has this id. */
  | 'not-found'
  /** A running pull is working on this model. */
  | 'busy'
  /** The id or an entry on disk could lead outside the models directory. Nothing changed. */
  | 'unsafe-path'
  /** Reading or changing the models directory failed. */
  | 'io';

/** A model store operation that was refused or failed. */
export class StoreError extends Error {
  override readonly name = 'StoreError';
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** Runs a file operation; every failure becomes a `StoreError` that says what was attempted. */
export async function inStore<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof StoreError) throw error;
    if (error instanceof PullError) {
      const code = error.code === 'unsafe-path' || error.code === 'busy' ? error.code : 'io';
      throw new StoreError(code, error.message, { cause: error });
    }
    const why = error instanceof Error ? error.message : String(error);
    throw new StoreError('io', `cannot ${what}: ${why}`, { cause: error });
  }
}
