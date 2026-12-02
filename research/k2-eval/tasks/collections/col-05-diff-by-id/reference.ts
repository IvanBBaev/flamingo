export type Row = { readonly id: string; readonly [field: string]: unknown };
export type RowDiff = { added: string[]; removed: string[]; changed: string[] };

function sameRow(a: Row, b: Row): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]));
}

export function diffById(before: readonly Row[], after: readonly Row[]): RowDiff {
  const old = new Map(before.map((row) => [row.id, row]));
  const now = new Set(after.map((row) => row.id));
  const added: string[] = [];
  const changed: string[] = [];
  for (const row of after) {
    const prev = old.get(row.id);
    if (prev === undefined) added.push(row.id);
    else if (!sameRow(prev, row)) changed.push(row.id);
  }
  const removed = before.filter((row) => !now.has(row.id)).map((row) => row.id);
  return { added, removed, changed };
}
