import { PullError } from '../pull/errors.ts';
import { StoreError } from '../store/errors.ts';

export type ImportErrorCode =
  /** Not one of `IMPORT_SOURCES`. */
  | 'unknown-source'
  /** The file to import is gone or is not a regular file. */
  | 'not-found'
  /** The store has another entry under that name. It is left alone. */
  | 'exists'
  /** The name or a path could lead somewhere it must not. */
  | 'unsafe-path'
  /** The directory of the other tool is larger than memfit is ready to search. */
  | 'too-many-entries'
  /** Reading the other tool's directory or writing the link failed. */
  | 'io';

/** An import that made no link. */
export class ImportError extends Error {
  override readonly name = 'ImportError';
  readonly code: ImportErrorCode;

  constructor(code: ImportErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** Runs a file operation; every failure becomes an `ImportError` that says what was attempted. */
export async function inImport<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ImportError) throw error;
    const why = error instanceof Error ? error.message : String(error);
    if (error instanceof PullError || error instanceof StoreError) {
      const code = error.code === 'unsafe-path' ? 'unsafe-path' : 'io';
      throw new ImportError(code, why, { cause: error });
    }
    throw new ImportError('io', `cannot ${what}: ${why}`, { cause: error });
  }
}
