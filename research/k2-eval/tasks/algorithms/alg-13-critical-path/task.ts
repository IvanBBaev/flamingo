import { eq, fn, randInt, rng, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-13-critical-path',
  title: 'Critical path of a pipeline',
  category: 'algorithms',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['criticalPath'],
  signature: `export type Step = {
  readonly id: string;
  readonly duration: number;
  readonly after: readonly string[];
};
export function criticalPath(steps: readonly Step[]): { total: number; path: string[] };`,
  prompt: `Implement \`criticalPath(steps)\` for a CI dashboard that highlights which pipeline steps
decide the total run time. Each step has an \`id\`, a non-negative integer \`duration\` and
the ids of the steps it must wait for (\`after\`, which may repeat an id).

- A step starts when all steps in its \`after\` list have finished (at time 0 if the list is
  empty) and finishes \`duration\` later. Steps run in parallel without limits.
- \`total\` is the largest finish time of any step (0 when there are no steps).
- \`path\` lists step ids in execution order, built backwards: start from the step with the
  largest finish time (on a tie, the smallest id in code-unit order, \`a < b\`). While the
  current step has a non-empty \`after\` list, move to the step in that list with the largest
  finish time (on a tie, the smallest id). Stop at a step whose \`after\` list is empty.
  An empty input gives \`path: []\`.
- Validate first and throw an \`Error\` in this priority order: two steps with the same id
  (message contains \`duplicate\`); an \`after\` entry naming no step (message contains
  \`unknown\`); steps that wait on each other in a loop, including a step waiting on itself
  (message contains \`cycle\`). Matching is case-insensitive.`,
};

type Step = { readonly id: string; readonly duration: number; readonly after: readonly string[] };
type CriticalPath = (steps: readonly Step[]) => { total: number; path: string[] };

function oracle(steps: readonly Step[]): { total: number; path: string[] } {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const memo = new Map<string, number>();
  const finish = (id: string): number => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    const s = byId.get(id) as Step;
    const value = s.duration + Math.max(0, ...s.after.map(finish));
    memo.set(id, value);
    return value;
  };
  const better = (x: string, y: string): boolean =>
    finish(x) > finish(y) || (finish(x) === finish(y) && x < y);
  let current: string | undefined;
  for (const s of steps) if (current === undefined || better(s.id, current)) current = s.id;
  if (current === undefined) return { total: 0, path: [] };
  const total = finish(current);
  const path = [current];
  for (;;) {
    const deps = (byId.get(current) as Step).after;
    if (deps.length === 0) break;
    let pick = deps[0] as string;
    for (const d of deps) if (better(d, pick)) pick = d;
    path.unshift(pick);
    current = pick;
  }
  return { total, path };
}

export async function check(mod: CandidateModule): Promise<void> {
  const criticalPath = fn<CriticalPath>(mod, 'criticalPath');
  eq(
    criticalPath([
      { id: 'lint', duration: 5, after: [] },
      { id: 'deploy', duration: 1, after: ['lint', 'test'] },
      { id: 'compile', duration: 10, after: [] },
      { id: 'test', duration: 1, after: ['compile'] },
      { id: 'docs', duration: 3, after: [] },
    ]),
    { total: 12, path: ['compile', 'test', 'deploy'] },
    'longest chain beats the longest single step',
  );
  eq(
    criticalPath([
      { id: 'z', duration: 1, after: ['y', 'x', 'y'] },
      { id: 'y', duration: 2, after: [] },
      { id: 'x', duration: 2, after: [] },
      { id: 'w', duration: 3, after: [] },
    ]),
    { total: 3, path: ['w'] },
    'tie on the end step picks the smallest id',
  );
  eq(
    criticalPath([
      { id: 'z', duration: 1, after: ['y', 'x'] },
      { id: 'y', duration: 2, after: [] },
      { id: 'x', duration: 2, after: [] },
    ]),
    { total: 3, path: ['x', 'z'] },
    'tie while walking back picks the smallest id',
  );
  eq(
    criticalPath([
      { id: 'b', duration: 0, after: ['a'] },
      { id: 'a', duration: 0, after: [] },
    ]),
    { total: 0, path: ['a'] },
    'zero durations tie on the end step',
  );
  eq(criticalPath([]), { total: 0, path: [] }, 'no steps');
  await throwsErr(
    () =>
      criticalPath([
        { id: 'a', duration: 1, after: ['ghost'] },
        { id: 'a', duration: 1, after: [] },
      ]),
    'duplicate outranks unknown',
    /duplicate/i,
  );
  await throwsErr(
    () =>
      criticalPath([
        { id: 'a', duration: 1, after: ['a'] },
        { id: 'b', duration: 1, after: ['ghost'] },
      ]),
    'unknown outranks cycle',
    /unknown/i,
  );
  await throwsErr(
    () =>
      criticalPath([
        { id: 'a', duration: 1, after: ['c'] },
        { id: 'b', duration: 1, after: ['a'] },
        { id: 'c', duration: 1, after: ['b'] },
        { id: 'd', duration: 1, after: [] },
      ]),
    'three-step loop',
    /cycle/i,
  );
  await throwsErr(
    () => criticalPath([{ id: 'self', duration: 1, after: ['self'] }]),
    'self loop',
    /cycle/i,
  );
  const next = rng(1313);
  for (let round = 0; round < 40; round += 1) {
    const n = randInt(next, 1, 12);
    const steps: Step[] = [];
    for (let i = 0; i < n; i += 1) {
      const after: string[] = [];
      for (let j = 0; j < i; j += 1) if (randInt(next, 0, 3) === 0) after.push(`s${j}`);
      steps.push({ id: `s${i}`, duration: randInt(next, 0, 6), after });
    }
    const shuffled = [...steps].reverse();
    eq(criticalPath(shuffled), oracle(shuffled), `random pipeline ${round}`);
  }
}
