// Near miss: the cursor compares only createdAt, so items sharing the cursor's time are skipped.
export type Item = { readonly id: string; readonly createdAt: number };
export type Cursor = { readonly createdAt: number; readonly id: string };

function cmp(a: Cursor, b: Cursor): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function pageAfter(
  items: readonly Item[],
  cursor: Cursor | null,
  limit: number,
): { items: Item[]; next: Cursor | null } {
  const sorted = [...items].sort(cmp);
  const rest =
    cursor === null ? sorted : sorted.filter((item) => item.createdAt > cursor.createdAt);
  const page = rest.slice(0, limit);
  const last = page[page.length - 1];
  const next =
    last !== undefined && rest.length > page.length
      ? { createdAt: last.createdAt, id: last.id }
      : null;
  return { items: page, next };
}
