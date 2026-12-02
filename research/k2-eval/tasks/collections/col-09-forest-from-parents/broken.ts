// Near miss: only a row that is its own parent is reported as a cycle; longer loops vanish.
export type ParentRow = { readonly id: string; readonly parent: string | null };
export type TreeNode = { id: string; children: TreeNode[] };

export function buildForest(rows: readonly ParentRow[]): TreeNode[] {
  const nodes = new Map<string, TreeNode>();
  for (const row of rows) {
    if (nodes.has(row.id)) throw new Error(`duplicate id: ${row.id}`);
    nodes.set(row.id, { id: row.id, children: [] });
  }
  for (const row of rows) {
    if (row.parent !== null && !nodes.has(row.parent)) {
      throw new Error(`missing parent: ${row.parent}`);
    }
  }
  for (const row of rows) {
    if (row.parent === row.id) throw new Error(`cycle at ${row.id}`);
  }
  const roots: TreeNode[] = [];
  for (const row of rows) {
    const node = nodes.get(row.id) as TreeNode;
    if (row.parent === null) roots.push(node);
    else (nodes.get(row.parent) as TreeNode).children.push(node);
  }
  return roots;
}
