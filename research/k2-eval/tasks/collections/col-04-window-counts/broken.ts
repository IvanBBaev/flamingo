// Near miss: an event exactly spanMs old is still counted (inclusive window start).
export function windowCounts(timestamps: readonly number[], spanMs: number): number[] {
  const out: number[] = [];
  let start = 0;
  for (let i = 0; i < timestamps.length; i += 1) {
    const t = timestamps[i] as number;
    while ((timestamps[start] as number) < t - spanMs) start += 1;
    out.push(i - start + 1);
  }
  return out;
}
