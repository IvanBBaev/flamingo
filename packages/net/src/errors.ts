import type { NetCall } from '@memfit/contracts';

/** Base of every error `net` throws. `call` is the log line written for the failed call. */
export class NetError extends Error {
  readonly call: NetCall | null;

  constructor(message: string, call: NetCall | null = null, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.call = call;
  }
}

/** The call was refused before a connection was opened. A refusal, not a failure (exit 2). */
export class NetRefusedError extends NetError {}

/** `--offline`: no outbound call is made. */
export class NetOfflineError extends NetRefusedError {}

/** The URL, its host or its purpose is not one memfit may call. */
export class NetHostError extends NetRefusedError {}

/** The call log cannot be written, so the call is not made. */
export class NetLogError extends NetRefusedError {}

/** The call was sent and did not complete: no response, a cut body, too many redirects. */
export class NetRequestError extends NetError {}
