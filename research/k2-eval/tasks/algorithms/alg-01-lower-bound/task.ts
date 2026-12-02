import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-01-lower-bound',
  title: 'First index at or above a threshold',
  category: 'algorithms',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['firstAtLeast'],
  signature: 'export function firstAtLeast(sorted: readonly number[], target: number): number;',
  prompt: `Implement \`firstAtLeast(sorted, target)\`, used to find where a time range starts in a
large sorted array of sample timestamps.

- \`sorted\` is sorted ascending and may contain repeated values; \`target\` is a finite
  number.
- Return the smallest index \`i\` with \`sorted[i] >= target\`. If no element qualifies,
  return \`sorted.length\` (so an empty array gives 0).
- It must run in O(log n) per call: it is called hundreds of thousands of times on arrays
  with a million elements. Do not modify \`sorted\`.`,
};

type FirstAtLeast = (sorted: readonly number[], target: number) => number;

export function check(mod: CandidateModule): void {
  const firstAtLeast = fn<FirstAtLeast>(mod, 'firstAtLeast');
  const small = [1, 3, 3, 3, 7, 9];
  eq(firstAtLeast(small, 3), 1, 'first of repeated values');
  eq(firstAtLeast(small, 4), 4, 'between values');
  eq(firstAtLeast(small, 0), 0, 'below all');
  eq(firstAtLeast(small, 9), 5, 'last element');
  eq(firstAtLeast(small, 10), 6, 'above all');
  eq(firstAtLeast(small, 2.5), 1, 'fractional target');
  eq(firstAtLeast([], 5), 0, 'empty');
  eq(firstAtLeast([4, 4, 4], 4), 0, 'all equal');

  // a[i] = 3 * floor(i / 3), so the answer is clamp(3 * ceil(t / 3), 0, n).
  const n = 1_000_000;
  const big = new Array<number>(n);
  for (let i = 0; i < n; i += 1) big[i] = 3 * Math.floor(i / 3);
  const next = rng(31337);
  for (let q = 0; q < 200_000; q += 1) {
    const t = randInt(next, -10, n + 10) + (q % 2 === 0 ? 0 : 0.5);
    const want = Math.min(n, Math.max(0, 3 * Math.ceil(t / 3)));
    const got = firstAtLeast(big, t);
    if (got !== want) eq(got, want, `large array, target ${t}`);
  }
}
