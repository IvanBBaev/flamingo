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

/** Compares bearer tokens in constant time, whatever their length. */
export function tokenChecker(token: string): (authorization: string | undefined) => boolean {
  const expected = digest(token);
  return (authorization) => {
    const given = /^bearer +(\S+)$/i.exec(authorization ?? '')?.[1];
    return given !== undefined && timingSafeEqual(digest(given), expected);
  };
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
