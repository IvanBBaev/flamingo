// Skeleton (P0-01). P0-02 replaces these stubs.
import { notImplemented, type MemorySample } from '@memfit/contracts';

/** One system-wide memory sample (free, wired, compressed, swap, pressure). */
export function probeMemory(): Promise<MemorySample> {
  return notImplemented('host-probe.probeMemory');
}
