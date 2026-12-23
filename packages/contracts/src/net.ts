import { z } from 'zod';

/** v1: frozen by W0-01a (data-contracts §1, §3.9). */
export const NET_CONTRACT_VERSION = 1;

export const NET_CALL_SCHEMA_ID = 'memfit.net-call/1';

/**
 * How an outbound call ended. `response`: the server answered, whatever the status.
 * `error`: the call was sent and no response arrived. `refused-offline` and `refused-host`:
 * memfit did not open a connection, because of `--offline` or the host allow-list.
 */
export const netOutcomeSchema = z.enum(['response', 'error', 'refused-offline', 'refused-host']);
export type NetOutcome = z.infer<typeof netOutcomeSchema>;

/**
 * One line of `~/.memfit/logs/net.jsonl`: an outbound call memfit made or refused (feature
 * F16). It has no query string, no headers and no bodies, so it cannot carry a credential, a
 * prompt or a completion. Unknown fields are rejected.
 */
export const netCallSchema = z
  .strictObject({
    schema: z.literal(NET_CALL_SCHEMA_ID),
    /** When the call started. */
    at: z.iso.datetime({ offset: true }),
    /** Why memfit made the call; `docs/privacy.md` lists every purpose. */
    purpose: z.string().regex(/^[a-z][a-z0-9-]*$/, 'lower-case letters, digits and dashes'),
    method: z.string().regex(/^[A-Z]+$/, 'upper-case HTTP method'),
    scheme: z.enum(['https', 'http']),
    /** Host name in lower case, with the port when the URL names one. */
    host: z
      .string()
      .regex(/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d{1,5})?$/, 'lower-case host with optional port'),
    /** URL path without the query string and the fragment. */
    path: z.string().regex(/^\/[^\s?#]*$/, 'absolute URL path without query or fragment'),
    outcome: netOutcomeSchema,
    /** HTTP status of the response; `null` for every other outcome. */
    status: z.int().min(100).max(599).nullable(),
    /** Body bytes sent. */
    bytesSent: z.int().nonnegative(),
    /** Body bytes received. */
    bytesReceived: z.int().nonnegative(),
    durationMs: z.number().nonnegative(),
  })
  .refine((call) => (call.outcome === 'response') === (call.status !== null), {
    message: 'a response has a status and every other outcome has none',
    path: ['status'],
  });
export type NetCall = z.infer<typeof netCallSchema>;
