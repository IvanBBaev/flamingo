// Skeleton (P0-01). P0-02 replaces these stubs.
import { notImplemented, type MemorySeries } from '@memfit/contracts';

export type SampleOptions = {
  /** Sampling interval in milliseconds. */
  readonly intervalMs: number;
  /** Stops sampling when aborted. */
  readonly signal?: AbortSignal;
};

/** Samples the physical footprint of a process tree until `signal` aborts. */
export function sampleFootprint(_pid: number, _options: SampleOptions): Promise<MemorySeries> {
  return notImplemented('footprint.sampleFootprint');
}
