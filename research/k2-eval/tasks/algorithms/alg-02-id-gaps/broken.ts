// Near miss: gaps are only emitted before a present id, so a missing tail after the last id is lost.
export function findGaps(ids: readonly number[], lo: number, hi: number): [number, number][] {
  if (lo > hi) return [];
  const inRange = [...new Set(ids)].filter((x) => x >= lo && x <= hi).sort((a, b) => a - b);
  if (inRange.length === 0) return [[lo, hi]];
  const out: [number, number][] = [];
  let expected = lo;
  for (const id of inRange) {
    if (id > expected) out.push([expected, id - 1]);
    expected = id + 1;
  }
  return out;
}
