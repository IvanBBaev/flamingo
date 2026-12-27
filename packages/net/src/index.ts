/**
 * `@memfit/net`: the only package that opens outbound connections (overview §3 rule 3,
 * feature F16). A call names its purpose, goes only to the hosts listed for that purpose,
 * is refused under `--offline`, sends no body, and is written to the call log without its
 * query string, headers or body.
 */
export * from './calls.ts';
export * from './client.ts';
export * from './errors.ts';
export * from './log.ts';
export * from './offline.ts';
