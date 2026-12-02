// Skeleton (P0-01). W1-06 replaces these stubs.
import { notImplemented, type GatewayConfig } from '@memfit/contracts';

export type GatewayHandle = {
  readonly url: string;
  close(): Promise<void>;
};

/** Starts the loopback listener with auth and allow-lists. */
export function startGateway(_config: GatewayConfig): Promise<GatewayHandle> {
  return notImplemented('gateway.startGateway');
}
