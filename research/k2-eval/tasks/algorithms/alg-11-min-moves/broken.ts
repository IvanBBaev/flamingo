// Near miss: greedily keeps every item that is ahead of the last kept one, which is not minimal.
export function itemsToMove(before: readonly string[], after: readonly string[]): string[] {
  const position = new Map(before.map((id, i) => [id, i]));
  const moved: string[] = [];
  let last = -1;
  for (const id of after) {
    const p = position.get(id) as number;
    if (p > last) last = p;
    else moved.push(id);
  }
  return moved;
}
