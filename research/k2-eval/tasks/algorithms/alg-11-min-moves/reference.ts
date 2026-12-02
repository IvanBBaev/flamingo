export function itemsToMove(before: readonly string[], after: readonly string[]): string[] {
  const position = new Map(before.map((id, i) => [id, i]));
  const seq = after.map((id) => position.get(id) as number);
  const tailIndex: number[] = [];
  const previous = new Array<number>(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i += 1) {
    const value = seq[i] as number;
    let lo = 0;
    let hi = tailIndex.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((seq[tailIndex[mid] as number] as number) < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[i] = tailIndex[lo - 1] as number;
    tailIndex[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tailIndex[tailIndex.length - 1] ?? -1; i !== -1; i = previous[i] as number) {
    keep.add(i);
  }
  return after.filter((_, i) => !keep.has(i));
}
