import { assert, eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'alg-11-min-moves',
  title: 'Fewest items to move when reordering a list',
  category: 'algorithms',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['itemsToMove'],
  signature:
    'export function itemsToMove(before: readonly string[], after: readonly string[]): string[];',
  prompt: `Implement \`itemsToMove(before, after)\`. A drag-and-drop list UI wants to animate a
reorder from \`before\` to \`after\` by moving as few items as possible and leaving the rest
where they are.

- \`before\` and \`after\` contain exactly the same ids, each id once (\`after\` is a
  permutation of \`before\`).
- Return a smallest possible set of ids such that all OTHER ids appear in the same relative
  order in \`before\` and in \`after\`. List the returned ids in the order they appear in
  \`after\`, each once.
- When several smallest sets exist, any one of them is accepted.
- Lists can hold 100,000 ids, so the solution must run in O(n log n). Do not modify the
  inputs.`,
};

type ItemsToMove = (before: readonly string[], after: readonly string[]) => string[];

function longestKept(before: readonly string[], after: readonly string[]): number {
  const pos = new Map(before.map((id, i) => [id, i]));
  const tails: number[] = [];
  for (const id of after) {
    const p = pos.get(id) as number;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((tails[mid] as number) < p) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = p;
  }
  return tails.length;
}

function verify(
  itemsToMove: ItemsToMove,
  before: readonly string[],
  after: readonly string[],
  label: string,
): void {
  const moved = itemsToMove(before, after);
  assert.ok(Array.isArray(moved), `${label}: result is an array`);
  const movedSet = new Set(moved);
  assert.equal(movedSet.size, moved.length, `${label}: ids are distinct`);
  const posAfter = new Map(after.map((id, i) => [id, i]));
  let lastAfter = -1;
  for (const id of moved) {
    const p = posAfter.get(id);
    assert.ok(p !== undefined, `${label}: unknown id ${String(id)}`);
    assert.ok(p > lastAfter, `${label}: ids listed in after order`);
    lastAfter = p;
  }
  const posBefore = new Map(before.map((id, i) => [id, i]));
  let lastBefore = -1;
  for (const id of after) {
    if (movedSet.has(id)) continue;
    const p = posBefore.get(id) as number;
    assert.ok(p > lastBefore, `${label}: kept ids keep their relative order (${id})`);
    lastBefore = p;
  }
  eq(moved.length, after.length - longestKept(before, after), `${label}: number of moves`);
}

function shuffle(ids: string[], next: () => number): string[] {
  const out = [...ids];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randInt(next, 0, i);
    const tmp = out[i] as string;
    out[i] = out[j] as string;
    out[j] = tmp;
  }
  return out;
}

export function check(mod: CandidateModule): void {
  const itemsToMove = fn<ItemsToMove>(mod, 'itemsToMove');
  const five = ['a', 'b', 'c', 'd', 'e'];
  eq(itemsToMove(five, ['e', 'a', 'b', 'c', 'd']), ['e'], 'last item moved to the front');
  eq(itemsToMove(five, ['b', 'c', 'd', 'e', 'a']), ['a'], 'first item moved to the end');
  eq(itemsToMove(five, five), [], 'unchanged');
  eq(itemsToMove([], []), [], 'empty');
  verify(itemsToMove, five, ['e', 'd', 'c', 'b', 'a'], 'reversed');
  verify(itemsToMove, five, ['b', 'a', 'd', 'c', 'e'], 'pairwise swaps');
  verify(itemsToMove, five, ['c', 'd', 'e', 'a', 'b'], 'rotation');
  const next = rng(1111);
  for (let round = 0; round < 40; round += 1) {
    const ids = Array.from({ length: randInt(next, 1, 30) }, (_, i) => `id${i}`);
    verify(itemsToMove, ids, shuffle(ids, next), `random reorder ${round}`);
  }
  const big = Array.from({ length: 100_000 }, (_, i) => `row-${i}`);
  const nearly = [...big];
  for (let k = 0; k < 2000; k += 1) {
    const i = randInt(next, 0, big.length - 1);
    const j = randInt(next, 0, big.length - 1);
    const tmp = nearly[i] as string;
    nearly[i] = nearly[j] as string;
    nearly[j] = tmp;
  }
  verify(itemsToMove, big, nearly, '100k rows, scattered swaps');
  verify(itemsToMove, big, shuffle(big, next), '100k rows, full shuffle');
}
