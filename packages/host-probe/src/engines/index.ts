// Skeleton (P0-01). W1-03 replaces these stubs.
import { notImplemented } from '@memfit/contracts';

export type InstalledEngine = {
  readonly engine: string;
  readonly path: string;
  readonly version: string;
};

/** Finds installed engines on PATH and in known locations. */
export function findEngines(): Promise<readonly InstalledEngine[]> {
  return notImplemented('host-probe.findEngines');
}
