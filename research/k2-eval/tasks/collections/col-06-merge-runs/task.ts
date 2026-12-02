import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-06-merge-runs',
  title: 'Stable k-way merge of sorted runs',
  category: 'collections',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['mergeRuns'],
  signature:
    'export function mergeRuns<T>(runs: readonly (readonly T[])[], keyOf: (item: T) => number): T[];',
  prompt: `Implement \`mergeRuns(runs, keyOf)\`, which merges log segments from several servers.
Each run is already sorted ascending by \`keyOf(item)\` (a finite number).

- Return all items of all runs in one array, ascending by key.
- Ties are stable: among items with equal keys, an item from a run with a lower index in
  \`runs\` comes first; within one run, items keep their order.
- Empty runs and an empty \`runs\` array are allowed. Do not modify the input arrays.`,
};

type MergeRuns = <T>(runs: readonly (readonly T[])[], keyOf: (item: T) => number) => T[];
type Ev = { readonly t: number; readonly tag: string };

function oracle(runs: readonly (readonly Ev[])[]): string[] {
  return runs
    .flatMap((run, r) => run.map((ev, i) => ({ ev, r, i })))
    .sort((a, b) => a.ev.t - b.ev.t || a.r - b.r || a.i - b.i)
    .map((x) => x.ev.tag);
}

export function check(mod: CandidateModule): void {
  const mergeRuns = fn<MergeRuns>(mod, 'mergeRuns');
  const key = (e: Ev): number => e.t;
  const runs: Ev[][] = [
    [
      { t: 1, tag: 'a1' },
      { t: 3, tag: 'a3' },
      { t: 3, tag: 'a3b' },
    ],
    [],
    [
      { t: 0, tag: 'c0' },
      { t: 3, tag: 'c3' },
      { t: 9, tag: 'c9' },
    ],
    [
      { t: 1, tag: 'd1' },
      { t: 3, tag: 'd3' },
    ],
  ];
  eq(
    mergeRuns(runs, key).map((e) => e.tag),
    ['c0', 'a1', 'd1', 'a3', 'a3b', 'c3', 'd3', 'c9'],
    'stable merge',
  );
  eq(mergeRuns([], key), [], 'no runs');
  eq(mergeRuns([[], []], key), [], 'only empty runs');
  const next = rng(99);
  for (let round = 0; round < 30; round += 1) {
    const k = randInt(next, 1, 6);
    const rs: Ev[][] = [];
    for (let r = 0; r < k; r += 1) {
      const n = randInt(next, 0, 12);
      let t = 0;
      const run: Ev[] = [];
      for (let i = 0; i < n; i += 1) {
        t += randInt(next, 0, 2);
        run.push({ t, tag: `${r}:${i}` });
      }
      rs.push(run);
    }
    eq(
      mergeRuns(rs, key).map((e) => e.tag),
      oracle(rs),
      `random merge ${round}`,
    );
  }
}
