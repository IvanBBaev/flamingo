/**
 * Why a file was not accepted as a GGUF model:
 * - `io`: the file cannot be opened or read;
 * - `bad-magic`: it does not start with `GGUF`;
 * - `unsupported-version`: a GGUF version or byte order this reader does not read;
 * - `truncated`: the file ends before something it announces;
 * - `limit`: a count or a size is larger than this reader accepts;
 * - `malformed`: a value that the format does not allow, or values that contradict each other;
 * - `missing-key`: a metadata key the summary needs is absent or has the wrong type;
 * - `invalid-argument`: the caller asked for something that cannot be estimated.
 */
export type GgufErrorCode =
  | 'io'
  | 'bad-magic'
  | 'unsupported-version'
  | 'truncated'
  | 'limit'
  | 'malformed'
  | 'missing-key'
  | 'invalid-argument';

/** The only error this package throws. The message says what is wrong with the file. */
export class GgufError extends Error {
  readonly code: GgufErrorCode;

  constructor(code: GgufErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'GgufError';
    this.code = code;
  }
}
