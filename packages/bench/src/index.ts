// Skeleton (P0-01). P0-04 replaces these stubs.
import { notImplemented, type BenchRecord } from '@memfit/contracts';

export type BenchOptions = {
  readonly recipe: string;
  readonly model: string;
};

/** Runs every workload and returns the sealed record. */
export function runBench(_options: BenchOptions): Promise<BenchRecord> {
  return notImplemented('bench.runBench');
}
