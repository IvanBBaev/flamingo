// Near miss: only the properties of the new row are compared, so a dropped property is missed.
export type Row = { readonly id: string; readonly [field: string]: unknown };
export type RowDiff = { added: string[]; removed: string[]; changed: string[] };

export function diffById(before: readonly Row[], after: readonly Row[]): RowDiff {
  const old = new Map(before.map((row) => [row.id, row]));
  const now = new Set(after.map((row) => row.id));
  const added: string[] = [];
  const changed: string[] = [];
  for (const row of after) {
    const prev = old.get(row.id);
    if (prev === undefined) added.push(row.id);
    else if (
      Object.keys(row).some((key) => !Object.hasOwn(prev, key) || !Object.is(prev[key], row[key]))
    )
      changed.push(row.id);
  }
  const removed = before.filter((row) => !now.has(row.id)).map((row) => row.id);
  return { added, removed, changed };
}
