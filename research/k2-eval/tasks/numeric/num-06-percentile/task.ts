import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-06-percentile',
  title: 'Percentile with linear interpolation',
  category: 'numeric',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['percentile'],
  signature: 'export function percentile(values: readonly number[], p: number): number;',
  prompt: `Implement \`percentile(values, p)\`, the \`p\`-th percentile of \`values\` with linear
interpolation between closest ranks.

- Sort a copy of \`values\` in ascending numeric order (do not modify the input array).
- With \`n\` values, \`rank = (p / 100) * (n - 1)\`. Let \`lo = Math.floor(rank)\` and
  \`hi = Math.ceil(rank)\`; the result is \`s[lo] + (s[hi] - s[lo]) * (rank - lo)\` where \`s\` is the
  sorted copy.
- Throw a \`RangeError\` when \`values\` is empty, when any value is not a finite number, or when
  \`p\` is not a number in the range 0..100 (inclusive; \`NaN\` is rejected).`,
};

type Percentile = (values: readonly number[], p: number) => number;

function rangeError(run: () => unknown, label: string): void {
  try {
    run();
  } catch (error) {
    eq(error instanceof RangeError, true, `${label}: throws a RangeError`);
    return;
  }
  eq('returned', 'threw', `${label}: throws a RangeError`);
}

export function check(mod: CandidateModule): void {
  const percentile = fn<Percentile>(mod, 'percentile');
  const close = (actual: number, expected: number, label: string): void => {
    assert.ok(Math.abs(actual - expected) <= 1e-9, `${label}: expected ${expected}, got ${actual}`);
  };
  const data = [15, 20, 35, 40, 50];
  close(percentile(data, 40), 29, 'p40');
  close(percentile(data, 0), 15, 'p0 is the minimum');
  close(percentile(data, 100), 50, 'p100 is the maximum');
  close(percentile(data, 50), 35, 'median');
  close(percentile(data, 90), 46, 'p90');
  const unsorted = [10, 9, 100, 2];
  close(percentile(unsorted, 50), 9.5, 'numeric sort, not lexicographic');
  eq(unsorted, [10, 9, 100, 2], 'input not mutated');
  close(percentile([7], 33), 7, 'single value');
  close(percentile([-5, -1, -10], 25), -7.5, 'negative values');
  close(percentile([1, 2, 3, 4], 12.5), 1.375, 'fractional p');
  rangeError(() => percentile([], 50), 'empty');
  rangeError(() => percentile([1, 2], -1), 'p below 0');
  rangeError(() => percentile([1, 2], 100.5), 'p above 100');
  rangeError(() => percentile([1, 2], Number.NaN), 'p is NaN');
  rangeError(() => percentile([1, Number.NaN], 50), 'NaN value');
  rangeError(() => percentile([1, Number.POSITIVE_INFINITY], 50), 'infinite value');
}
