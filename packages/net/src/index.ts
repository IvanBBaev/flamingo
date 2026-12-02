// Skeleton (P0-01). W1-07 replaces these stubs.
import { notImplemented, type NetCall } from '@memfit/contracts';

export type NetRequest = {
  readonly url: string;
  readonly purpose: string;
};

/** The only outbound request path; logs a NetCall and honours `--offline`. */
export function request(
  _req: NetRequest,
): Promise<{ readonly status: number; readonly call: NetCall }> {
  return notImplemented('net.request');
}
