import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'obj-07-diff',
  title: 'Structural diff as an ordered operation list',
  category: 'objects',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['diff'],
  signature: `export type Path = (string | number)[];
export type Op =
  | { op: 'add'; path: Path; value: unknown }
  | { op: 'remove'; path: Path }
  | { op: 'replace'; path: Path; value: unknown };
export function diff(before: unknown, after: unknown): Op[];`,
  prompt: `Implement \`diff(before, after)\`, which returns the list of operations that turns
\`before\` into \`after\`. Both values are JSON-like: \`null\`, booleans, finite numbers, strings,
arrays and plain objects, nested to any depth.

Each operation is a plain object with exactly these keys:
\`{ op: 'add', path, value }\`, \`{ op: 'remove', path }\` or \`{ op: 'replace', path, value }\`.
\`path\` is an array of steps from the root: object keys as strings, array indexes as numbers.
\`value\` is the value from \`after\` (it may be shared, not copied).

\`compare(x, y, path)\` produces the operations, and \`diff\` returns \`compare(before, after, [])\`:

- Both plain objects: go through the union of both key sets sorted with the default
  \`Array.prototype.sort()\` order. A key only in \`x\` gives \`remove\` at \`[...path, key]\`; a key
  only in \`y\` gives \`add\` with \`y[key]\`; a key in both appends \`compare(x[key], y[key],
  [...path, key])\`.
- Both arrays: let \`n\` be the shorter length. First, for each index \`i\` from \`0\` to \`n - 1\`
  in ascending order, append \`compare(x[i], y[i], [...path, i])\`. Then, for each index from
  \`n\` up to \`y.length - 1\` in ascending order, \`add\` \`y[i]\`. Then, for each index from
  \`x.length - 1\` down to \`n\` (descending, so applying removes in order keeps the remaining
  indexes valid), \`remove\` it.
- Otherwise (primitives, or values of different kinds such as an array and an object, or
  \`null\` and an object): no operation if \`x === y\`; else one \`replace\` at \`path\` with
  \`y\`.

Equal inputs give \`[]\`.`,
};

type Path = (string | number)[];
type Op =
  | { op: 'add'; path: Path; value: unknown }
  | { op: 'remove'; path: Path }
  | { op: 'replace'; path: Path; value: unknown };
type Diff = (before: unknown, after: unknown) => Op[];

export function check(mod: CandidateModule): void {
  const diff = fn<Diff>(mod, 'diff');
  eq(diff({ a: 1, b: [1, 2] }, { a: 1, b: [1, 2] }), [], 'equal');
  eq(diff(1, 2), [{ op: 'replace', path: [], value: 2 }], 'root primitive');
  eq(
    diff({ b: 1, a: 1, c: { d: 1 } }, { a: 2, c: { d: 1, e: null }, z: true }),
    [
      { op: 'replace', path: ['a'], value: 2 },
      { op: 'remove', path: ['b'] },
      { op: 'add', path: ['c', 'e'], value: null },
      { op: 'add', path: ['z'], value: true },
    ],
    'object keys in sorted order',
  );
  eq(
    diff({ B: 1, a: 1, '10': 1, '9': 1 }, {}),
    [
      { op: 'remove', path: ['10'] },
      { op: 'remove', path: ['9'] },
      { op: 'remove', path: ['B'] },
      { op: 'remove', path: ['a'] },
    ],
    'default sort order',
  );
  eq(
    diff({ list: [1, 2, 3, 4, 5] }, { list: [1, 9] }),
    [
      { op: 'replace', path: ['list', 1], value: 9 },
      { op: 'remove', path: ['list', 4] },
      { op: 'remove', path: ['list', 3] },
      { op: 'remove', path: ['list', 2] },
    ],
    'array shrink removes descending',
  );
  eq(
    diff([{ id: 1 }], [{ id: 2 }, 'x', ['y']]),
    [
      { op: 'replace', path: [0, 'id'], value: 2 },
      { op: 'add', path: [1], value: 'x' },
      { op: 'add', path: [2], value: ['y'] },
    ],
    'array growth adds ascending',
  );
  eq(
    diff({ a: [1], b: { c: 1 }, n: null }, { a: { 0: 1 }, b: null, n: {} }),
    [
      { op: 'replace', path: ['a'], value: { 0: 1 } },
      { op: 'replace', path: ['b'], value: null },
      { op: 'replace', path: ['n'], value: {} },
    ],
    'kind changes replace',
  );
  eq(diff({ s: 'x' }, { s: 'x' }), [], 'equal strings');
  eq(diff([], []), [], 'empty arrays');
  eq(diff({ m: [[1, 2]] }, { m: [[1]] }), [{ op: 'remove', path: ['m', 0, 1] }], 'nested arrays');
}
