import { assert, eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-11-multi-key-sort',
  title: 'Multi-key table sort with null placement',
  category: 'collections',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['sortRows'],
  signature: `export type SortKey = {
  readonly path: string;
  readonly dir: 'asc' | 'desc';
  readonly nulls: 'first' | 'last';
};
export function sortRows<R extends object>(rows: readonly R[], keys: readonly SortKey[]): R[];`,
  prompt: `Implement \`sortRows(rows, keys)\`, the sort behind a data grid with multi-column sorting.

- \`path\` is a dotted property path such as \`'owner.name'\`. Resolve it by reading each
  segment in turn; if an intermediate value is \`null\`, \`undefined\` or not an object, or the
  final value is \`undefined\` or \`null\`, the row's value for that key is "null".
- Non-null values are finite numbers or strings. Before sorting, check each key separately:
  if its non-null values across all rows include both numbers and strings, throw a
  \`TypeError\`. (Other value types do not occur.)
- Compare two rows key by key, in the order of \`keys\`; the first key that distinguishes them
  decides:
  - both null: equal on this key;
  - exactly one null: with \`nulls: 'first'\` the null row comes first, with \`'last'\` it
    comes last. This placement does not depend on \`dir\`;
  - otherwise numbers compare numerically and strings by code unit (\`a < b\`), ascending for
    \`dir: 'asc'\` and descending for \`'desc'\`.
- Rows equal on every key keep their original relative order (stable). With no keys the
  result is a copy in the original order.
- Return a new array containing the same row objects; do not modify \`rows\`.`,
};

type SortKey = {
  readonly path: string;
  readonly dir: 'asc' | 'desc';
  readonly nulls: 'first' | 'last';
};
type SortRows = <R extends object>(rows: readonly R[], keys: readonly SortKey[]) => R[];
type Ticket = {
  readonly id: number;
  readonly priority?: number | null;
  readonly owner?: { readonly name?: string | null } | null;
};

function read(row: object, path: string): number | string | null {
  let value: unknown = row;
  for (const part of path.split('.')) {
    if (value === null || typeof value !== 'object') return null;
    value = (value as Record<string, unknown>)[part];
  }
  return value === undefined || value === null ? null : (value as number | string);
}

function oracle<R extends object>(rows: readonly R[], keys: readonly SortKey[]): R[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      for (const key of keys) {
        const x = read(a.row, key.path);
        const y = read(b.row, key.path);
        if (x === null && y === null) continue;
        if (x === null) return key.nulls === 'first' ? -1 : 1;
        if (y === null) return key.nulls === 'first' ? 1 : -1;
        if (x === y) continue;
        const c = x < y ? -1 : 1;
        return key.dir === 'asc' ? c : -c;
      }
      return a.index - b.index;
    })
    .map((x) => x.row);
}

export function check(mod: CandidateModule): void {
  const sortRows = fn<SortRows>(mod, 'sortRows');
  const tickets: Ticket[] = [
    { id: 1, priority: 2, owner: { name: 'mia' } },
    { id: 2, priority: null, owner: { name: 'Zed' } },
    { id: 3, priority: 5, owner: null },
    { id: 4, priority: 2, owner: { name: 'Ann' } },
    { id: 5, owner: { name: 'mia' } },
    { id: 6, priority: 5, owner: { name: null } },
    { id: 7, priority: 2, owner: { name: 'mia' } },
  ];
  const ids = (rows: readonly Ticket[]): number[] => rows.map((t) => t.id);
  eq(
    ids(sortRows(tickets, [{ path: 'priority', dir: 'desc', nulls: 'last' }])),
    [3, 6, 1, 4, 7, 2, 5],
    'desc keeps nulls last and is stable',
  );
  eq(
    ids(sortRows(tickets, [{ path: 'priority', dir: 'asc', nulls: 'first' }])),
    [2, 5, 1, 4, 7, 3, 6],
    'asc with nulls first',
  );
  eq(
    ids(
      sortRows(tickets, [
        { path: 'owner.name', dir: 'asc', nulls: 'last' },
        { path: 'priority', dir: 'desc', nulls: 'first' },
      ]),
    ),
    [4, 2, 5, 1, 7, 3, 6],
    'dotted path, code-unit strings, second key, nested null',
  );
  eq(ids(sortRows(tickets, [])), [1, 2, 3, 4, 5, 6, 7], 'no keys');
  eq(ids(tickets), [1, 2, 3, 4, 5, 6, 7], 'input untouched');
  assert.notEqual(sortRows(tickets, []), tickets, 'returns a new array');
  assert.throws(
    () => sortRows([{ v: 1 }, { v: null }, { v: 'x' }], [{ path: 'v', dir: 'asc', nulls: 'last' }]),
    TypeError,
    'mixed number and string values',
  );

  const next = rng(1111);
  const pick = (): number | string | null | undefined => {
    const r = randInt(next, 0, 9);
    return r < 2 ? null : r < 3 ? undefined : r;
  };
  for (let round = 0; round < 30; round += 1) {
    const rows: { id: number; a?: unknown; b?: { c?: unknown } | null }[] = [];
    const n = randInt(next, 0, 25);
    for (let i = 0; i < n; i += 1) {
      const a = pick();
      const c = pick();
      rows.push({
        id: i,
        a: typeof a === 'number' ? a % 4 : a,
        b: randInt(next, 0, 5) === 0 ? null : { c: typeof c === 'number' ? `s${c % 3}` : c },
      });
    }
    const keys: SortKey[] = [
      {
        path: 'a',
        dir: randInt(next, 0, 1) === 0 ? 'asc' : 'desc',
        nulls: randInt(next, 0, 1) === 0 ? 'first' : 'last',
      },
      {
        path: 'b.c',
        dir: randInt(next, 0, 1) === 0 ? 'asc' : 'desc',
        nulls: randInt(next, 0, 1) === 0 ? 'first' : 'last',
      },
    ];
    eq(
      sortRows(rows, keys).map((r) => r.id),
      oracle(rows, keys).map((r) => r.id),
      `random grid ${round}`,
    );
  }
}
