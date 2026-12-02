import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-04-window-counts',
  title: 'Trailing event counts over a time span',
  category: 'collections',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['windowCounts'],
  signature:
    'export function windowCounts(timestamps: readonly number[], spanMs: number): number[];',
  prompt: `Implement \`windowCounts(timestamps, spanMs)\` for a monitoring dashboard.

\`timestamps\` are event times in milliseconds, sorted ascending (equal values may repeat).
\`spanMs\` is a positive number. Return an array of the same length where entry \`i\` is the
number of indices \`j <= i\` with \`timestamps[j] > timestamps[i] - spanMs\`, i.e. the events
in the half-open window \`(timestamps[i] - spanMs, timestamps[i]]\` that were recorded at or
before index \`i\`. An event exactly \`spanMs\` older than event \`i\` is outside its window.
An event later in the array never counts for an earlier index, even with an equal timestamp.`,
};

type WindowCounts = (timestamps: readonly number[], spanMs: number) => number[];

function oracle(ts: readonly number[], span: number): number[] {
  return ts.map((t, i) => ts.slice(0, i + 1).filter((u) => u > t - span).length);
}

export function check(mod: CandidateModule): void {
  const windowCounts = fn<WindowCounts>(mod, 'windowCounts');
  eq(
    windowCounts([0, 100, 1000, 1000, 1500, 2000, 3000], 1000),
    [1, 2, 2, 3, 3, 2, 1],
    'boundary is exclusive, duplicates count by index',
  );
  eq(windowCounts([], 10), [], 'empty');
  eq(windowCounts([5, 5, 5], 1), [1, 2, 3], 'equal timestamps');
  const next = rng(4242);
  for (let round = 0; round < 40; round += 1) {
    const ts: number[] = [];
    let t = randInt(next, 0, 50);
    const n = randInt(next, 1, 60);
    for (let i = 0; i < n; i += 1) {
      t += randInt(next, 0, 3) === 0 ? 0 : randInt(next, 1, 40);
      ts.push(t);
    }
    const span = randInt(next, 1, 120);
    eq(windowCounts(ts, span), oracle(ts, span), `random case ${round}`);
  }
}
