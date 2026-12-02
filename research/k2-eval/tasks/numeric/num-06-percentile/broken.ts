// Near miss: sorts with the default comparator, which orders numbers as strings.
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new RangeError('no values');
  if (!values.every((v) => Number.isFinite(v))) throw new RangeError('non-finite value');
  if (!(p >= 0 && p <= 100)) throw new RangeError('p must be within 0..100');
  const sorted = [...values].sort();
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const low = sorted[lo] ?? 0;
  const high = sorted[hi] ?? 0;
  return low + (high - low) * (rank - lo);
}
