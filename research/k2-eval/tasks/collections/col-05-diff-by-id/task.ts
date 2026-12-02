import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-05-diff-by-id',
  title: 'Diff two snapshots of keyed rows',
  category: 'collections',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['diffById'],
  signature: `export type Row = { readonly id: string; readonly [field: string]: unknown };
export type RowDiff = { added: string[]; removed: string[]; changed: string[] };
export function diffById(before: readonly Row[], after: readonly Row[]): RowDiff;`,
  prompt: `Implement \`diffById(before, after)\`, which compares two snapshots of a table. Each
\`Row\` has a string \`id\`; ids are unique within each snapshot.

- \`added\`: ids present only in \`after\`, in \`after\` order.
- \`removed\`: ids present only in \`before\`, in \`before\` order.
- \`changed\`: ids present in both whose rows differ, in \`after\` order. Two rows are equal
  when they have the same set of own enumerable property names and every property value is
  the same by \`Object.is\` (a shallow comparison: nested objects compare by identity, \`NaN\`
  equals \`NaN\`). A property that is present with the value \`undefined\` differs from a
  property that is absent.
- Each list is empty when nothing qualifies.`,
};

type Row = { readonly id: string; readonly [field: string]: unknown };
type DiffById = (
  before: readonly Row[],
  after: readonly Row[],
) => { added: string[]; removed: string[]; changed: string[] };

export function check(mod: CandidateModule): void {
  const diffById = fn<DiffById>(mod, 'diffById');
  const shared = { deep: true };
  const before: Row[] = [
    { id: 'a', n: 1 },
    { id: 'b', n: 2, note: 'x' },
    { id: 'c', n: Number.NaN },
    { id: 'd', tags: shared },
    { id: 'e', n: 5 },
    { id: 'f', n: 6, gone: undefined },
  ];
  const after: Row[] = [
    { id: 'g', n: 7 },
    { id: 'f', n: 6 },
    { id: 'd', tags: shared },
    { id: 'c', n: Number.NaN },
    { id: 'b', n: 2 },
    { id: 'a', n: 10 },
    { id: 'h', n: 8 },
  ];
  eq(
    diffById(before, after),
    { added: ['g', 'h'], removed: ['e'], changed: ['f', 'b', 'a'] },
    'mixed snapshot',
  );
  eq(
    diffById([{ id: 'x', o: { v: 1 } }], [{ id: 'x', o: { v: 1 } }]),
    { added: [], removed: [], changed: ['x'] },
    'nested objects compare by identity',
  );
  eq(
    diffById([{ id: 'x' }], [{ id: 'x', extra: undefined }]),
    { added: [], removed: [], changed: ['x'] },
    'added undefined property',
  );
  eq(diffById([], []), { added: [], removed: [], changed: [] }, 'empty');
}
