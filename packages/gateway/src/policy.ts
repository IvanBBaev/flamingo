import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders } from 'node:http';

/** `Host` values that name this listener. Anything else is a rebinding or a foreign name. */
export function allowedHosts(port: number): ReadonlySet<string> {
  const names = ['127.0.0.1', 'localhost'];
  // A client leaves out port 80, the default of the scheme.
  return new Set([...names.map((name) => `${name}:${port}`), ...(port === 80 ? names : [])]);
}

/** True when the request names this listener, exactly once. */
export function hostAllowed(req: IncomingMessage, hosts: ReadonlySet<string>): boolean {
  const values = req.headersDistinct['host'] ?? [];
  return values.length === 1 && hosts.has((values[0] ?? '').toLowerCase());
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Checks the token of a request, given as `Authorization: Bearer` or as `x-api-key`. Every
 * credential the request carries must be the token, so two different ones are refused. The
 * comparison takes constant time, whatever the length.
 */
export function tokenChecker(token: string): (req: IncomingMessage) => boolean {
  const expected = digest(token);
  return (req) => {
    const given = [
      ...(req.headersDistinct['authorization'] ?? []).map(
        (value) => /^bearer +(\S+)$/i.exec(value)?.[1] ?? '',
      ),
      ...(req.headersDistinct['x-api-key'] ?? []),
    ];
    const wrong = given.filter((value) => !timingSafeEqual(digest(value), expected));
    return given.length > 0 && wrong.length === 0;
  };
}

/**
 * True for `/health` and for paths below `/v1/`: the engine's own routes (`/slots`, `/props`)
 * stay out of reach. A path the engine could resolve to somewhere else is not allowed either.
 */
export function pathAllowed(target: string): boolean {
  const path = target.split('?', 1)[0] ?? '';
  if (path === '/health') return true;
  if (!path.startsWith('/v1/')) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return false;
  }
  // A `%` that is left was encoded twice.
  if (/[%\\#]/.test(decoded)) return false;
  return decoded
    .slice(1)
    .split('/')
    .every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/**
 * True when the request has no body or declares it as JSON. A page can post a form or plain
 * text to any address without a preflight, but not JSON.
 */
export function bodyTypeAllowed(req: IncomingMessage): boolean {
  const hasBody =
    req.headers['transfer-encoding'] !== undefined ||
    Number(req.headers['content-length'] ?? 0) > 0;
  if (!hasBody) return true;
  const types = req.headersDistinct['content-type'] ?? [];
  const mediaType = types[0]?.split(';', 1)[0]?.trim().toLowerCase();
  return types.length === 1 && mediaType === 'application/json';
}

const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];

/** Headers about the caller or the gateway token; the engine has no use for them. */
const NOT_FOR_ENGINE = [
  'authorization',
  'cookie',
  'expect',
  'forwarded',
  'host',
  'origin',
  'referer',
  'x-api-key',
];

function endToEnd(
  headers: IncomingHttpHeaders,
  dropped: readonly string[],
  droppedPrefix: string,
): OutgoingHttpHeaders {
  const named = (headers.connection ?? '').split(',').map((name) => name.trim().toLowerCase());
  const drop = new Set([...HOP_BY_HOP, ...dropped, ...named]);
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name, value]) => value !== undefined && !drop.has(name) && !name.startsWith(droppedPrefix),
    ),
  );
}

/** Headers for the engine. The body keeps the framing it arrived with. */
export function engineRequestHeaders(
  headers: IncomingHttpHeaders,
  apiKey: string | null,
): OutgoingHttpHeaders {
  const out = endToEnd(headers, NOT_FOR_ENGINE, 'sec-');
  // Set after the filter, so a `Connection: content-length` cannot take the framing away.
  delete out['content-length'];
  if (headers['transfer-encoding'] !== undefined) out['transfer-encoding'] = 'chunked';
  else if (headers['content-length'] !== undefined) {
    out['content-length'] = headers['content-length'];
  }
  out['host'] = 'localhost';
  if (apiKey !== null) out['authorization'] = `Bearer ${apiKey}`;
  return out;
}

/** Headers for the client. `llama-server` reflects any origin, so its CORS headers are dropped. */
export function clientResponseHeaders(
  headers: IncomingHttpHeaders,
  origin: string | undefined,
): OutgoingHttpHeaders {
  const out = endToEnd(headers, [], 'access-control-');
  if (origin === undefined) return out;
  return {
    ...out,
    ...corsHeaders(origin),
    vary: headers.vary === undefined ? 'Origin' : `${headers.vary}, Origin`,
  };
}

/** Lets the page of an allow-listed origin read the response. Never sends credentials. */
export function corsHeaders(origin: string | undefined): OutgoingHttpHeaders {
  return origin === undefined ? {} : { 'access-control-allow-origin': origin, vary: 'Origin' };
}
