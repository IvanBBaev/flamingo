import { eq, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-09-forest-from-parents',
  title: 'Build a category tree from parent links',
  category: 'collections',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['buildForest'],
  signature: `export type ParentRow = { readonly id: string; readonly parent: string | null };
export type TreeNode = { id: string; children: TreeNode[] };
export function buildForest(rows: readonly ParentRow[]): TreeNode[];`,
  prompt: `Implement \`buildForest(rows)\`, which turns flat category rows from a database into a
tree for a navigation menu. Each row has an \`id\` and a \`parent\` (\`null\` for a root).

- Return the root nodes in the order their rows appear in \`rows\`. Each node is a plain object
  with exactly two properties, \`id\` and \`children\`; \`children\` lists the child nodes in
  the order their rows appear in \`rows\` (a child may appear before its parent).
- Validate the input and throw an \`Error\` in this priority order (the first rule that is
  violated decides the message):
  1. Two rows share an id: the message contains the word \`duplicate\`.
  2. A row's \`parent\` is not \`null\` and is not the id of any row: the message contains
     \`missing parent\`.
  3. Following parent links from some row never reaches a root (this includes a row that is
     its own parent): the message contains \`cycle\`.
  Matching is case-insensitive.
- An empty input gives \`[]\`. Do not modify the input.`,
};

type ParentRow = { readonly id: string; readonly parent: string | null };
type TreeNode = { id: string; children: TreeNode[] };
type BuildForest = (rows: readonly ParentRow[]) => TreeNode[];

const leaf = (id: string): TreeNode => ({ id, children: [] });

export async function check(mod: CandidateModule): Promise<void> {
  const buildForest = fn<BuildForest>(mod, 'buildForest');
  const rows: ParentRow[] = [
    { id: 'shoes', parent: 'apparel' },
    { id: 'apparel', parent: null },
    { id: 'boots', parent: 'shoes' },
    { id: 'books', parent: null },
    { id: 'hats', parent: 'apparel' },
    { id: 'sneakers', parent: 'shoes' },
  ];
  eq(
    buildForest(rows),
    [
      {
        id: 'apparel',
        children: [{ id: 'shoes', children: [leaf('boots'), leaf('sneakers')] }, leaf('hats')],
      },
      leaf('books'),
    ],
    'children before parents, input order kept',
  );
  eq(buildForest([]), [], 'empty');
  await throwsErr(
    () =>
      buildForest([
        { id: 'a', parent: null },
        { id: 'a', parent: null },
      ]),
    'duplicate id',
    /duplicate/i,
  );
  await throwsErr(
    () =>
      buildForest([
        { id: 'a', parent: 'ghost' },
        { id: 'b', parent: 'b' },
      ]),
    'missing parent outranks cycle',
    /missing parent/i,
  );
  await throwsErr(
    () =>
      buildForest([
        { id: 'a', parent: 'b' },
        { id: 'b', parent: 'zzz' },
        { id: 'b', parent: null },
      ]),
    'duplicate outranks missing parent',
    /duplicate/i,
  );
  await throwsErr(() => buildForest([{ id: 'self', parent: 'self' }]), 'self parent', /cycle/i);
  await throwsErr(
    () =>
      buildForest([
        { id: 'root', parent: null },
        { id: 'x', parent: 'y' },
        { id: 'y', parent: 'x' },
      ]),
    'two-node cycle',
    /cycle/i,
  );
  await throwsErr(
    () =>
      buildForest([
        { id: 'tail', parent: 'c' },
        { id: 'a', parent: 'b' },
        { id: 'b', parent: 'c' },
        { id: 'c', parent: 'a' },
        { id: 'root', parent: null },
      ]),
    'three-node cycle with a tail',
    /cycle/i,
  );
  const chain: ParentRow[] = [{ id: 'n0', parent: null }];
  for (let i = 1; i < 3000; i += 1) chain.push({ id: `n${i}`, parent: `n${i - 1}` });
  let depth = 0;
  let node = buildForest(chain)[0];
  while (node !== undefined) {
    depth += 1;
    node = node.children[0];
  }
  eq(depth, 3000, 'deep chain');
}
