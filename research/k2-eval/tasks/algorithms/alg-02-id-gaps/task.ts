import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-02-id-gaps',
  title: 'Missing ranges in a sequence of ids',
  category: 'algorithms',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['findGaps'],
  signature:
    'export function findGaps(ids: readonly number[], lo: number, hi: number): [number, number][];',
  prompt: `Implement \`findGaps(ids, lo, hi)\`, which reports which invoice numbers are missing from
an export. All arguments are integers.

- Consider every integer in the inclusive range \`[lo, hi]\`. Return the integers that do not
  occur in \`ids\` as maximal runs \`[first, last]\` (both inclusive), in ascending order. A
  single missing number \`x\` is reported as \`[x, x]\`.
- \`ids\` may be unsorted, may contain duplicates, and may contain values outside
  \`[lo, hi]\` (ignore those).
- If \`lo > hi\` return \`[]\`. Do not modify \`ids\`.`,
};

type FindGaps = (ids: readonly number[], lo: number, hi: number) => [number, number][];

function oracle(ids: readonly number[], lo: number, hi: number): [number, number][] {
  const have = new Set(ids);
  const out: [number, number][] = [];
  for (let x = lo; x <= hi; x += 1) {
    if (have.has(x)) continue;
    const last = out[out.length - 1];
    if (last !== undefined && last[1] === x - 1) last[1] = x;
    else out.push([x, x]);
  }
  return out;
}

export function check(mod: CandidateModule): void {
  const findGaps = fn<FindGaps>(mod, 'findGaps');
  eq(
    findGaps([7, 3, 4, 4, 10, 99, -5], 1, 12),
    [
      [1, 2],
      [5, 6],
      [8, 9],
      [11, 12],
    ],
    'leading, inner and trailing gaps',
  );
  eq(findGaps([1, 2, 3], 1, 3), [], 'no gaps');
  eq(findGaps([], 4, 6), [[4, 6]], 'everything missing');
  eq(findGaps([5], 5, 5), [], 'single present');
  eq(findGaps([1, 3], 1, 3), [[2, 2]], 'single missing number');
  eq(findGaps([1, 2], 3, 2), [], 'lo above hi');
  eq(
    findGaps([-3, -1], -4, 0),
    [
      [-4, -4],
      [-2, -2],
      [0, 0],
    ],
    'negative ids',
  );
  const next = rng(2020);
  for (let round = 0; round < 50; round += 1) {
    const lo = randInt(next, -20, 20);
    const hi = lo + randInt(next, -2, 40);
    const ids: number[] = [];
    const n = randInt(next, 0, 50);
    for (let i = 0; i < n; i += 1) ids.push(randInt(next, lo - 5, hi + 5));
    eq(findGaps(ids, lo, hi), oracle(ids, lo, hi), `random ids ${round}`);
  }
}
