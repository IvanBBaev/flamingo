import { z } from 'zod';

/** v1: frozen by W0-01c (data-contracts §1, §3.11). */
export const GATEWAY_CONTRACT_VERSION = 1;

export const GATEWAY_CONFIG_SCHEMA_ID = 'memfit.gateway-config/1';

const DEFAULT_PORTS: Readonly<Record<string, string>> = { http: '80', https: '443' };

/** A browser leaves the default port out of `Origin`, so an entry that names it never matches. */
function hasMatchablePort(origin: string): boolean {
  const [, scheme = '', port] = /^([^:]+):\/\/.*?(?::(\d+))?$/.exec(origin) ?? [];
  return port === undefined || (Number(port) <= 65_535 && DEFAULT_PORTS[scheme] !== port);
}

/**
 * An origin exactly as a browser sends it in the `Origin` header: scheme, host and optional
 * port, in lower case, without a path. The wildcard `*` and the opaque origin `null` are
 * rejected, because each of them would let in pages the user did not name.
 */
export const allowedOriginSchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9+.-]*:\/\/(?:[a-z0-9._-]+|\[[0-9a-f:.]+\])(?::[1-9]\d{0,4})?$/,
    'lower-case origin: scheme://host with an optional port and no path',
  )
  .refine(hasMatchablePort, 'port up to 65535, left out when it is the default of the scheme');

/**
 * `~/.memfit/config.json`: what the user may set on the gateway (ADR 0004). It has no bind
 * address, because the gateway listens on 127.0.0.1 only, and no token, because the token
 * lives in the Keychain or in a `0600` file. Unknown fields are rejected, so neither can be
 * added by hand.
 */
export const gatewayConfigSchema = z.strictObject({
  schema: z.literal(GATEWAY_CONFIG_SCHEMA_ID),
  /** Port on 127.0.0.1; `null` picks a random free one at every start. */
  port: z.int().min(1).max(65_535).nullable(),
  /** Origins that may call the gateway from a browser; empty: none. */
  allowedOrigins: z.array(allowedOriginSchema),
  limits: z.strictObject({
    /** Largest request body; a larger one is refused. */
    requestBytes: z.int().positive(),
    /** Largest request line and header block together. */
    headerBytes: z.int().positive(),
    /** Requests proxied at the same time. */
    concurrentStreams: z.int().positive(),
  }),
});
export type GatewayConfig = z.infer<typeof gatewayConfigSchema>;
