import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'num-05-allocate-cents',
  title: 'Split money by weights with the largest-remainder rule',
  category: 'numeric',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['allocate'],
  signature: 'export function allocate(totalCents: number, weights: number[]): number[];',
  prompt: `Implement \`allocate(totalCents, weights)\`, which splits an amount of cents into parts
proportional to \`weights\` so that the parts are whole cents and add up to exactly \`totalCents\`.

- \`totalCents\` is a non-negative integer and every weight is a non-negative integer;
  \`totalCents * sum(weights)\` stays below \`Number.MAX_SAFE_INTEGER\`.
- Throw a \`RangeError\` when \`weights\` is empty or all weights are zero.
- With \`S = sum(weights)\`, part \`i\` starts as \`floor(totalCents * weights[i] / S)\`. The cents
  still missing are then handed out one each to the parts with the largest remainder
  \`(totalCents * weights[i]) % S\`; among equal remainders the lower index goes first.
- Return the parts in the order of \`weights\` (a new array).`,
};

type Allocate = (totalCents: number, weights: number[]) => number[];

function oracle(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => Math.floor((total * w) / sum));
  let missing = total - parts.reduce((a, b) => a + b, 0);
  const order = weights
    .map((w, i) => ({ i, r: (total * w) % sum }))
    .sort((x, y) => y.r - x.r || x.i - y.i);
  for (const { i } of order) {
    if (missing === 0) break;
    parts[i] = (parts[i] ?? 0) + 1;
    missing -= 1;
  }
  return parts;
}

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
  const allocate = fn<Allocate>(mod, 'allocate');
  eq(allocate(100, [1, 1, 1]), [34, 33, 33], 'three ways');
  eq(allocate(101, [1, 1, 2]), [25, 25, 51], 'largest remainder wins');
  eq(allocate(5, [1, 1, 1, 1, 1, 1]), [1, 1, 1, 1, 1, 0], 'ties by index');
  eq(allocate(0, [1, 2]), [0, 0], 'nothing to split');
  eq(allocate(7, [0, 1, 0]), [0, 7, 0], 'zero weights get nothing');
  eq(allocate(1000, [70, 20, 10]), [700, 200, 100], 'exact split');
  eq(allocate(10, [3, 3, 4]), [3, 3, 4], 'exact with uneven weights');
  eq(allocate(1, [5, 2, 6]), [0, 0, 1], 'single cent to largest remainder');
  rangeError(() => allocate(10, []), 'no weights');
  rangeError(() => allocate(10, [0, 0]), 'all zero weights');
  const weights = [2, 3];
  allocate(9, weights);
  eq(weights, [2, 3], 'weights not mutated');
  const next = rng(505);
  for (let round = 0; round < 80; round += 1) {
    const total = randInt(next, 0, 100000);
    const ws: number[] = Array.from({ length: randInt(next, 1, 8) }, () => randInt(next, 0, 9));
    if (!ws.some((w) => w > 0)) ws.push(1);
    eq(allocate(total, ws), oracle(total, ws), `allocate(${total}, [${ws.join(', ')}])`);
  }
}
