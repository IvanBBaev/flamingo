import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-03-unique-by',
  title: 'De-duplicate records by key, keeping the first or last',
  category: 'collections',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['uniqueBy'],
  signature:
    "export function uniqueBy<T>(items: readonly T[], keyOf: (item: T) => unknown, keep: 'first' | 'last'): T[];",
  prompt: `Implement \`uniqueBy(items, keyOf, keep)\`, which removes records with a duplicate key.

- Keys are compared like \`Map\` keys (SameValueZero).
- \`keep: 'first'\` keeps the first record of each key; \`keep: 'last'\` keeps the last one.
- The result lists the kept records in the order of their own positions in \`items\` (for
  \`'last'\`, that is where the last record of a key sits, not where its key first appeared).
- Return a new array; do not modify \`items\`.`,
};

type UniqueBy = <T>(
  items: readonly T[],
  keyOf: (item: T) => unknown,
  keep: 'first' | 'last',
) => T[];

type Rec = { readonly k: string; readonly v: number };

export function check(mod: CandidateModule): void {
  const uniqueBy = fn<UniqueBy>(mod, 'uniqueBy');
  const rows: readonly Rec[] = Object.freeze([
    { k: 'a', v: 1 },
    { k: 'b', v: 1 },
    { k: 'a', v: 2 },
    { k: 'c', v: 1 },
    { k: 'b', v: 2 },
  ]);
  const key = (r: Rec): string => r.k;
  eq(
    uniqueBy(rows, key, 'first').map((r) => `${r.k}${r.v}`),
    ['a1', 'b1', 'c1'],
    'keep first',
  );
  eq(
    uniqueBy(rows, key, 'last').map((r) => `${r.k}${r.v}`),
    ['a2', 'c1', 'b2'],
    'keep last, ordered by the kept position',
  );
  eq(
    uniqueBy([1, 2, 3], (n) => n, 'last'),
    [1, 2, 3],
    'no duplicates',
  );
  eq(
    uniqueBy([], (n) => n, 'first'),
    [],
    'empty',
  );
  eq(
    uniqueBy([Number.NaN, 0, -0, Number.NaN], (n) => n, 'last'),
    [-0, Number.NaN],
    'SameValueZero: NaN equal, 0 equals -0',
  );
}
