import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-01-chunk',
  title: 'Split a batch into fixed-size chunks',
  category: 'collections',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['chunk'],
  signature: 'export function chunk<T>(items: readonly T[], size: number): T[][];',
  prompt: `Implement \`chunk(items, size)\`, used to send records to an API in batches.

- Split \`items\` into consecutive chunks of exactly \`size\` items, in order; only the last
  chunk may be shorter. Never return an empty chunk.
- An empty \`items\` array gives an empty result.
- If \`size\` is not a positive integer (0, negative, fractional, NaN, Infinity), throw a
  \`RangeError\`.
- Do not modify \`items\`; the chunks are new arrays.`,
};

type Chunk = <T>(items: readonly T[], size: number) => T[][];

export function check(mod: CandidateModule): void {
  const chunk = fn<Chunk>(mod, 'chunk');
  const seven = Object.freeze([1, 2, 3, 4, 5, 6, 7]);
  eq(chunk(seven, 3), [[1, 2, 3], [4, 5, 6], [7]], 'last chunk shorter');
  eq(
    chunk(Object.freeze([1, 2, 3, 4, 5, 6]), 3),
    [
      [1, 2, 3],
      [4, 5, 6],
    ],
    'exact multiple',
  );
  eq(chunk(Object.freeze(['a', 'b']), 5), [['a', 'b']], 'size above length');
  eq(chunk(Object.freeze(['a', 'b']), 1), [['a'], ['b']], 'size one');
  eq(chunk([], 4), [], 'empty input');
  for (const bad of [0, -2, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => chunk([1, 2], bad), RangeError, `size ${String(bad)}`);
  }
  const source = [1, 2, 3];
  const result = chunk(source, 3);
  assert.notEqual(result[0], source, 'chunks are new arrays');
}
