export function findGaps(ids: readonly number[], lo: number, hi: number): [number, number][] {
  if (lo > hi) return [];
  const inRange = [...new Set(ids)].filter((x) => x >= lo && x <= hi).sort((a, b) => a - b);
  const out: [number, number][] = [];
  let expected = lo;
  for (const id of inRange) {
    if (id > expected) out.push([expected, id - 1]);
    expected = id + 1;
  }
  if (expected <= hi) out.push([expected, hi]);
  return out;
}
