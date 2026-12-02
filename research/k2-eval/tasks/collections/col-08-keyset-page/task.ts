import { eq, fn, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-08-keyset-page',
  title: 'Keyset pagination over (createdAt, id)',
  category: 'collections',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['pageAfter'],
  signature: `export type Item = { readonly id: string; readonly createdAt: number };
export type Cursor = { readonly createdAt: number; readonly id: string };
export function pageAfter(
  items: readonly Item[],
  cursor: Cursor | null,
  limit: number,
): { items: Item[]; next: Cursor | null };`,
  prompt: `Implement \`pageAfter(items, cursor, limit)\`, an in-memory version of keyset
pagination for an API. \`items\` are in any order; ids are unique; \`createdAt\` is an integer.
\`limit\` is a positive integer.

- The canonical order is \`createdAt\` ascending, then \`id\` ascending (code-unit comparison).
- With \`cursor === null\` the page starts at the first item. Otherwise the page contains only
  items strictly after the cursor position in the canonical order: \`createdAt\` greater than
  the cursor's, or equal \`createdAt\` and \`id\` greater than the cursor's. The cursor need not
  match an existing item.
- \`items\` of the result: the first \`limit\` such items, in canonical order (the same objects
  as in the input).
- \`next\`: \`null\` if no item comes after the last returned one (or the page is empty);
  otherwise \`{ createdAt, id }\` of the last returned item, as a new plain object.
- Do not modify the input array.`,
};

type Item = { readonly id: string; readonly createdAt: number };
type Cursor = { readonly createdAt: number; readonly id: string };
type PageAfter = (
  items: readonly Item[],
  cursor: Cursor | null,
  limit: number,
) => { items: Item[]; next: Cursor | null };

export function check(mod: CandidateModule): void {
  const pageAfter = fn<PageAfter>(mod, 'pageAfter');
  const data: Item[] = [
    { id: 'd', createdAt: 20 },
    { id: 'b', createdAt: 10 },
    { id: 'c', createdAt: 10 },
    { id: 'a', createdAt: 30 },
    { id: 'e', createdAt: 10 },
  ];
  const snapshot = data.map((x) => x.id);
  const ids = (page: { items: Item[] }): string[] => page.items.map((x) => x.id);
  const p1 = pageAfter(data, null, 2);
  eq(ids(p1), ['b', 'c'], 'first page');
  eq(p1.next, { createdAt: 10, id: 'c' }, 'first cursor');
  const p2 = pageAfter(data, p1.next, 2);
  eq(ids(p2), ['e', 'd'], 'second page continues inside a createdAt tie');
  eq(p2.next, { createdAt: 20, id: 'd' }, 'second cursor');
  const p3 = pageAfter(data, p2.next, 2);
  eq(ids(p3), ['a'], 'last page');
  eq(p3.next, null, 'no more items');
  eq(pageAfter(data, null, 5).next, null, 'exact fit has no next');
  eq(ids(pageAfter(data, { createdAt: 10, id: 'bb' }, 10)), ['c', 'e', 'd', 'a'], 'gap cursor');
  eq(pageAfter(data, { createdAt: 99, id: 'z' }, 3), { items: [], next: null }, 'past end');
  eq(
    data.map((x) => x.id),
    snapshot,
    'input untouched',
  );
  const next = rng(808);
  for (let round = 0; round < 20; round += 1) {
    const n = randInt(next, 1, 40);
    const rows: Item[] = [];
    for (let i = 0; i < n; i += 1) rows.push({ id: `r${i}`, createdAt: randInt(next, 0, 6) });
    const canon = [...rows]
      .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((x) => x.id);
    const limit = randInt(next, 1, 7);
    const seen: string[] = [];
    let cursor: Cursor | null = null;
    for (let guard = 0; guard <= n; guard += 1) {
      const page = pageAfter(rows, cursor, limit);
      seen.push(...ids(page));
      cursor = page.next;
      if (cursor === null) break;
    }
    eq(seen, canon, `walk all pages ${round}`);
  }
}
