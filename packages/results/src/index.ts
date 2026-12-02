// Skeleton (P0-01). W1-10 replaces these stubs.
import {
  notImplemented,
  type BenchRecord,
  type CheckOptions,
  type CheckReport,
} from '@memfit/contracts';

/** Loads every committed row under `results/rows/`. */
export function loadRows(_repoRoot: string): Promise<readonly BenchRecord[]> {
  return notImplemented('results.loadRows');
}

/** Checks schema, hash and labels of every committed row. The skeleton has none: ok. */
export function checkAll(_options: CheckOptions): Promise<CheckReport> {
  return Promise.resolve({ ok: true, checked: 0, errors: [] });
}
