import { NET_CALL_SCHEMA_ID, type NetCall, type NetOutcome } from '@memfit/contracts';
import { OUTBOUND_CALLS, isPurpose, refusalReason, type OutboundCall } from './calls.ts';
import {
  NetError,
  NetHostError,
  NetLogError,
  NetOfflineError,
  NetRefusedError,
  NetRequestError,
} from './errors.ts';
import { fileLog, type NetLog } from './log.ts';
import { isForcedOffline } from './offline.ts';

/** Bodies up to this size are buffered when the request has no `receive`. */
export const DEFAULT_MAX_BUFFERED_BYTES = 1024 * 1024;
/** Time allowed until the response head arrives. */
export const DEFAULT_HEAD_TIMEOUT_MS = 30_000;
/** Redirects followed before the request fails; every one is checked and logged. */
export const MAX_REDIRECTS = 5;
/** The only identification memfit sends: no version, no machine, no user. */
export const USER_AGENT = 'memfit';
/**
 * Request headers a caller may set, in lower case. Nothing here can carry a credential or
 * a cookie; `range` and `if-range` are what a resumed download needs.
 */
export const ALLOWED_REQUEST_HEADERS: readonly string[] = [
  'accept',
  'if-none-match',
  'if-range',
  'range',
];

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type NetResponseHead = {
  readonly status: number;
  readonly headers: Headers;
  /** The URL that answered, after redirects. */
  readonly url: string;
};

/** Takes the body chunk by chunk, in order. A rejection stops the call. */
export type NetSink = (chunk: Uint8Array) => void | Promise<void>;

export type NetRequest = {
  readonly url: string;
  /** Why the call is made; one of the purposes in `OUTBOUND_CALLS`. */
  readonly purpose: string;
  /** memfit only reads: there is no request body. */
  readonly method?: 'GET' | 'HEAD';
  /** Only the names in `ALLOWED_REQUEST_HEADERS`. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  /**
   * Called once with the final response head. Returns where the body goes; without a sink
   * the body is buffered, up to `maxBufferedBytes`.
   */
  readonly receive?: (head: NetResponseHead) => NetSink | undefined;
  readonly maxBufferedBytes?: number;
  readonly headTimeoutMs?: number;
};

export type NetResponse = NetResponseHead & {
  /** The buffered body; empty when a sink took it. */
  readonly body: Uint8Array;
  /** The log lines of this request: one per redirect followed, then the final call. */
  readonly calls: readonly NetCall[];
};

export type NetClientOptions = {
  /**
   * `--offline`: every call is refused before a connection is opened. `false` does not
   * override `forceOffline()`.
   */
  readonly offline: boolean;
  /** The calls this client may make; default `OUTBOUND_CALLS`. */
  readonly calls?: readonly OutboundCall[];
  /** Where the call log goes; default `~/.memfit/logs/net.jsonl`. */
  readonly log?: NetLog;
  readonly fetch?: typeof fetch;
  /** Wall clock for `NetCall.at`. */
  readonly now?: () => Date;
  /** Monotonic clock in milliseconds for `NetCall.durationMs`. */
  readonly clock?: () => number;
};

export type NetClient = {
  /**
   * Makes one documented outbound call and resolves when its body has been read. Every
   * call it makes or refuses is in the call log before the promise settles. Throws
   * `NetOfflineError`, `NetHostError` or `NetLogError` when no connection was opened, and
   * `NetRequestError` when the call did not complete. A response with an error status is
   * returned, not thrown.
   */
  request(request: NetRequest): Promise<NetResponse>;
};

type Attempt = {
  readonly url: URL;
  readonly purpose: string;
  readonly method: 'GET' | 'HEAD';
  readonly at: Date;
  readonly started: number;
};

function describe(attempt: Attempt): string {
  return `${attempt.method} ${attempt.url.protocol}//${attempt.url.host}${attempt.url.pathname} (${attempt.purpose})`;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The only module that opens outbound connections (overview §3 rule 3). */
export function createNetClient(options: NetClientOptions): NetClient {
  const calls = options.calls ?? OUTBOUND_CALLS;
  const log = options.log ?? fileLog();
  const fetchImpl = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const clock = options.clock ?? (() => performance.now());

  const record = async (
    attempt: Attempt,
    outcome: NetOutcome,
    status: number | null,
    bytesReceived: number,
  ): Promise<NetCall> => {
    const call: NetCall = {
      schema: NET_CALL_SCHEMA_ID,
      at: attempt.at.toISOString(),
      purpose: attempt.purpose,
      method: attempt.method,
      scheme: attempt.url.protocol === 'https:' ? 'https' : 'http',
      host: attempt.url.host,
      path: attempt.url.pathname,
      outcome,
      status,
      bytesSent: 0,
      bytesReceived,
      durationMs: Math.max(0, clock() - attempt.started),
    };
    try {
      await log.append(call);
    } catch (error) {
      throw new NetLogError(`cannot write the call log: ${message(error)}`, call, {
        cause: error,
      });
    }
    return call;
  };

  /** Refuses or passes one hop. A refusal is logged where the URL allows a log line. */
  const admit = async (attempt: Attempt): Promise<void> => {
    if (options.offline || isForcedOffline()) {
      const call = await record(attempt, 'refused-offline', null, 0);
      throw new NetOfflineError(`offline (--offline): refused ${describe(attempt)}`, call);
    }
    const reason = refusalReason(attempt.url, attempt.purpose, calls);
    if (reason !== null) {
      const call = await record(attempt, 'refused-host', null, 0);
      throw new NetHostError(`refused ${describe(attempt)}: ${reason}`, call);
    }
  };

  const request = async (req: NetRequest): Promise<NetResponse> => {
    if (!isPurpose(req.purpose)) {
      throw new NetHostError(`refused a call with the malformed purpose "${req.purpose}"`);
    }
    const method = req.method ?? 'GET';
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      throw new NetHostError(`refused a call to a malformed URL (${req.purpose})`);
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new NetHostError(`refused a ${url.protocol} URL (${req.purpose}): not http(s)`);
    }
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers ?? {})) {
      if (!ALLOWED_REQUEST_HEADERS.includes(name.toLowerCase())) {
        throw new NetRefusedError(`refused a call with the request header "${name}"`);
      }
      headers[name.toLowerCase()] = value;
    }
    // Byte counts and resumed downloads need the body as it is stored, not a compressed form.
    headers['accept-encoding'] = 'identity';
    headers['user-agent'] = USER_AGENT;
    try {
      await log.open();
    } catch (error) {
      throw new NetLogError(`cannot write the call log, no call is made: ${message(error)}`, null, {
        cause: error,
      });
    }

    const made: NetCall[] = [];
    const maxBuffered = req.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
    for (let hop = 0; ; hop += 1) {
      const attempt: Attempt = { url, purpose: req.purpose, method, at: now(), started: clock() };
      await admit(attempt);

      const timeout = AbortSignal.timeout(req.headTimeoutMs ?? DEFAULT_HEAD_TIMEOUT_MS);
      const head = new AbortController();
      const stopHead = (): void => head.abort(timeout.reason);
      timeout.addEventListener('abort', stopHead, { once: true });
      const signal = req.signal ? AbortSignal.any([req.signal, head.signal]) : head.signal;

      let response: Response;
      try {
        response = await fetchImpl(url, {
          method,
          headers,
          redirect: 'manual',
          credentials: 'omit',
          signal,
        });
      } catch (error) {
        const call = await record(attempt, 'error', null, 0);
        throw new NetRequestError(`${describe(attempt)} failed: ${message(error)}`, call, {
          cause: error,
        });
      } finally {
        timeout.removeEventListener('abort', stopHead);
      }

      if (REDIRECT_STATUSES.has(response.status)) {
        await response.body?.cancel();
        const call = await record(attempt, 'response', response.status, 0);
        made.push(call);
        const location = response.headers.get('location');
        if (location === null || hop >= MAX_REDIRECTS) {
          const why = location === null ? 'a redirect without a location' : 'too many redirects';
          throw new NetRequestError(`${describe(attempt)} failed: ${why}`, call);
        }
        let next: URL | null = null;
        try {
          next = new URL(location, url);
        } catch {
          // Reported below.
        }
        if (next === null || (next.protocol !== 'https:' && next.protocol !== 'http:')) {
          throw new NetRequestError(`${describe(attempt)} failed: malformed redirect`, call);
        }
        url = next;
        continue;
      }

      const responseHead: NetResponseHead = {
        status: response.status,
        headers: response.headers,
        url: url.href,
      };
      let received = 0;
      const chunks: Uint8Array[] = [];
      try {
        const sink = req.receive?.(responseHead);
        if (response.body !== null) {
          for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
            received += chunk.byteLength;
            if (sink !== undefined) {
              await sink(chunk);
            } else if (received > maxBuffered) {
              throw new Error(`the response is larger than ${maxBuffered} bytes`);
            } else {
              chunks.push(chunk);
            }
          }
        }
      } catch (error) {
        await response.body?.cancel().catch(() => undefined);
        const call = await record(attempt, 'response', response.status, received);
        if (error instanceof NetError) throw error;
        throw new NetRequestError(`${describe(attempt)} failed: ${message(error)}`, call, {
          cause: error,
        });
      }
      made.push(await record(attempt, 'response', response.status, received));
      const body = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { ...responseHead, body, calls: made };
    }
  };

  return { request };
}
