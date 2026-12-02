// Near miss: a booking that ends exactly when another starts is treated as overlapping.
export type Booking = { readonly start: number; readonly end: number; readonly value: number };

export function maxValue(bookings: readonly Booking[]): number {
  const sorted = [...bookings].sort((a, b) => a.end - b.end);
  const best: number[] = [0];
  for (let i = 0; i < sorted.length; i += 1) {
    const job = sorted[i] as Booking;
    let lo = 0;
    let hi = i;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((sorted[mid] as Booking).end < job.start) lo = mid + 1;
      else hi = mid;
    }
    best.push(Math.max(best[i] as number, (best[lo] as number) + job.value));
  }
  return best[sorted.length] as number;
}
