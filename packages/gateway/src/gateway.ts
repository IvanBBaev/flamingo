import {
  createServer,
  request,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { pipeline } from 'node:stream';
import type { GatewayConfig } from '@memfit/contracts';
import { parseGatewayConfig } from './config.ts';
import { errnoOf, GatewayError, messageOf } from './errors.ts';
import { secureSocket } from './paths.ts';
import {
  allowedHosts,
  bodyTypeAllowed,
  clientResponseHeaders,
  corsHeaders,
  engineRequestHeaders,
  hostAllowed,
  pathAllowed,
  tokenChecker,
} from './policy.ts';
import { TOKEN_PATTERN } from './token.ts';

/** The only address the gateway binds (ADR 0004). */
export const GATEWAY_HOST = '127.0.0.1';

/** How long a refused client may keep sending before its connection is cut. */
const LINGER_MS = 1000;
/** How long the engine may send nothing. Provisional: a long prefill is silent as well. */
const ENGINE_IDLE_MS = 15 * 60 * 1000;
const PREFLIGHT_MAX_AGE_S = 600;

/** Where the engine listens. The tcp form is only for engines without UNIX socket support. */
export type EngineAddress =
  | { readonly kind: 'unix'; readonly path: string }
  | { readonly kind: 'tcp'; readonly port: number; readonly apiKey: string };

export type GatewayOptions = {
  readonly config: GatewayConfig;
  /** From `loadOrCreateToken`. */
  readonly token: string;
  readonly engine: EngineAddress;
};

export type GatewayHandle = {
  /** `http://127.0.0.1:<port>` */
  readonly url: string;
  readonly port: number;
  /** Stops listening and cuts the open streams. */
  close(): Promise<void>;
};

/**
 * Starts the only listener other processes can reach: loopback, token, allow-lists for Host,
 * Origin and path, and a streaming proxy to the engine. Prompts and answers pass through; they are
 * never logged, cached or put into an error.
 */
export async function startGateway(options: GatewayOptions): Promise<GatewayHandle> {
  const config = parseGatewayConfig(options.config);
  const { engine } = options;
  if (!TOKEN_PATTERN.test(options.token)) {
    throw new GatewayError('token-invalid', 'the gateway token is not 32 bytes in hex');
  }
  if (engine.kind === 'unix') await secureSocket(engine.path);
  else if (engine.apiKey === '') {
    throw new GatewayError('token-invalid', 'an engine on a loopback port needs an API key');
  }

  const tokenMatches = tokenChecker(options.token);
  const origins = new Set(config.allowedOrigins);
  let hosts: ReadonlySet<string> = new Set();
  let active = 0;

  function handle(req: IncomingMessage, res: ServerResponse, expectsContinue: boolean): void {
    if (!hostAllowed(req, hosts)) return refuse(req, res, 403, 'host_not_allowed');
    const origin = req.headers.origin;
    if (origin !== undefined && !origins.has(origin)) {
      return refuse(req, res, 403, 'origin_not_allowed');
    }
    const cors = corsHeaders(origin);
    if (
      origin !== undefined &&
      req.method === 'OPTIONS' &&
      req.headers['access-control-request-method'] !== undefined
    ) {
      // A browser sends no token with a preflight. This answer comes from here, not the engine.
      res.writeHead(204, { ...cors, ...preflightHeaders(req) }).end();
      return;
    }
    if (!tokenMatches(req)) {
      return refuse(req, res, 401, 'invalid_token', {
        ...cors,
        'www-authenticate': 'Bearer',
      });
    }
    // An absolute URL here would ask for a proxy to somewhere else.
    if (!(req.url ?? '').startsWith('/')) return refuse(req, res, 400, 'invalid_path', cors);
    if (!pathAllowed(req.url ?? '')) return refuse(req, res, 404, 'path_not_allowed', cors);
    if (!bodyTypeAllowed(req)) return refuse(req, res, 415, 'unsupported_media_type', cors);
    if (Number(req.headers['content-length'] ?? 0) > config.limits.requestBytes) {
      return refuse(req, res, 413, 'request_too_large', cors);
    }
    if (active >= config.limits.concurrentStreams) {
      return refuse(req, res, 429, 'too_many_streams', {
        ...cors,
        'retry-after': '1',
      });
    }
    active += 1;
    res.once('close', () => {
      active -= 1;
    });
    if (expectsContinue) res.writeContinue();
    forward(req, res, origin);
  }

  function forward(req: IncomingMessage, res: ServerResponse, origin: string | undefined): void {
    const cors = corsHeaders(origin);
    /** Set once the outcome is known; later errors of the engine connection are its echo. */
    let settled = false;
    const upstream = request({
      ...(engine.kind === 'unix'
        ? { socketPath: engine.path }
        : { host: GATEWAY_HOST, port: engine.port }),
      method: req.method,
      path: req.url,
      headers: engineRequestHeaders(req.headers, engine.kind === 'tcp' ? engine.apiKey : null),
      // One connection per request: a reused one can be closed by the engine under a new prompt.
      agent: false,
    });
    const settle = (status: number, code: Refusal): void => {
      if (settled) return;
      settled = true;
      req.unpipe(upstream);
      upstream.destroy();
      refuse(req, res, status, code, cors);
    };

    const idle = setTimeout(() => {
      // The engine is not silent when it waits for a client that does not read.
      if (res.writableNeedDrain) idle.refresh();
      else if (settled) upstream.destroy();
      else settle(504, 'engine_timeout');
    }, ENGINE_IDLE_MS);
    upstream.on('socket', (socket) => socket.on('data', () => idle.refresh()));

    upstream.on('response', (reply) => {
      if (settled) {
        reply.destroy();
        return;
      }
      settled = true;
      res.writeHead(reply.statusCode ?? 502, clientResponseHeaders(reply.headers, origin));
      // The client sees the headers during a long prefill, before the first token.
      res.flushHeaders();
      // An engine that dies mid-stream cuts the client off instead of faking a clean end.
      pipeline(reply, res, () => {
        upstream.destroy();
        cutUnfinishedUpload(req);
      });
    });
    upstream.on('error', () => settle(502, 'engine_unreachable'));
    upstream.on('close', () => {
      clearTimeout(idle);
      settle(502, 'engine_unreachable');
    });
    // The client left: stop the engine from generating for nobody.
    res.once('close', () => {
      settled = true;
      upstream.destroy();
    });

    let received = 0;
    req.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > config.limits.requestBytes) settle(413, 'request_too_large');
    });
    req.pipe(upstream);
  }

  const server = createServer({ maxHeaderSize: config.limits.headerBytes }, (req, res) =>
    handle(req, res, false),
  );
  // Without this listener Node asks for the body before the checks have run.
  server.on('checkContinue', (req: IncomingMessage, res: ServerResponse) => handle(req, res, true));

  await new Promise<void>((resolve, reject) => {
    server.once('error', (error) => {
      const detail =
        errnoOf(error) === 'EADDRINUSE' ? 'the port is already in use' : messageOf(error);
      reject(
        new GatewayError(
          'listen-failed',
          `cannot listen on ${GATEWAY_HOST}:${config.port ?? 0}: ${detail}`,
          { cause: error },
        ),
      );
    });
    server.listen({ host: GATEWAY_HOST, port: config.port ?? 0, exclusive: true }, resolve);
  });
  const { port } = server.address() as AddressInfo;
  hosts = allowedHosts(port);

  let closing: Promise<void> | undefined;
  return {
    url: `http://${GATEWAY_HOST}:${port}`,
    port,
    close: () =>
      (closing ??= new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      })),
  };
}

function preflightHeaders(req: IncomingMessage): OutgoingHttpHeaders {
  const asked = req.headers['access-control-request-headers'];
  return {
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
    ...(asked === undefined ? {} : { 'access-control-allow-headers': asked }),
    'access-control-max-age': String(PREFLIGHT_MAX_AGE_S),
  };
}

const MESSAGES = {
  host_not_allowed: 'The Host header does not name this gateway.',
  origin_not_allowed: 'This origin is not in the allow-list.',
  invalid_token: 'A valid gateway token is required.',
  invalid_path: 'The request target must be a path.',
  path_not_allowed: 'Only /v1/... and /health are available.',
  unsupported_media_type: 'A request body must be application/json.',
  request_too_large: 'The request body is larger than the configured limit.',
  too_many_streams: 'The configured number of concurrent requests is already running.',
  engine_unreachable: 'The engine did not answer.',
  engine_timeout: 'The engine sent nothing for too long.',
} as const;
type Refusal = keyof typeof MESSAGES;

/** Answers with an OpenAI-style error of fixed text; nothing of the request is repeated. */
function refuse(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  code: Refusal,
  headers: OutgoingHttpHeaders = {},
): void {
  const message = MESSAGES[code];
  const body = JSON.stringify({
    error: { message, type: 'gateway_error', code },
  });
  res.writeHead(status, {
    ...headers,
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  });
  // Ending the response lets Node close the connection, so that waits for the upload.
  res.write(body);
  cutUnfinishedUpload(req, () => res.end());
}

/**
 * Lets a client that is still sending read the answer first: closing at once would reset the
 * connection under it. What arrives in the meantime is discarded. Calls `done` when the upload
 * is over, by itself or because it was cut.
 */
function cutUnfinishedUpload(req: IncomingMessage, done: () => void = () => {}): void {
  if (req.complete || req.destroyed) return done();
  const timer = setTimeout(() => {
    done();
    req.socket.destroy();
  }, LINGER_MS);
  timer.unref();
  const over = (): void => {
    clearTimeout(timer);
    done();
  };
  req.once('end', over);
  req.once('close', over);
  req.resume();
}
