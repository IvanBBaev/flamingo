/** Thrown by skeleton stubs until the owning roadmap story implements them. */
export class NotImplementedError extends Error {
  readonly what: string;

  constructor(what: string) {
    super(`not implemented: ${what}`);
    this.name = 'NotImplementedError';
    this.what = what;
  }
}

/** Throws a {@link NotImplementedError} for `what`; typed `never` so stubs need no return. */
export function notImplemented(what: string): never {
  throw new NotImplementedError(what);
}
