export type PullErrorCode =
  /** The id, the file name or a path on disk could lead outside the models directory. */
  | 'unsafe-path'
  /** Another file already has the final name. It is left alone. */
  | 'exists-mismatch'
  /** The server answered with a status or a range that cannot be used. */
  | 'http'
  /** The server's file is not as large as expected. */
  | 'size-mismatch'
  /** The downloaded bytes are not the expected file. They are deleted. */
  | 'sha-mismatch'
  /** The transfer stopped early; what arrived is kept and the next call resumes. */
  | 'interrupted'
  /** Another process is pulling the same file. */
  | 'busy'
  /** Reading or writing the models directory failed. */
  | 'io';

export type PullErrorOptions = ErrorOptions & { readonly bytesOnDisk?: number };

/** A pull that did not put a file under its final name. */
export class PullError extends Error {
  override readonly name = 'PullError';
  readonly code: PullErrorCode;
  /** For `interrupted`: bytes kept for the next attempt. */
  readonly bytesOnDisk: number | null;

  constructor(code: PullErrorCode, message: string, options?: PullErrorOptions) {
    super(message, options);
    this.code = code;
    this.bytesOnDisk = options?.bytesOnDisk ?? null;
  }
}
