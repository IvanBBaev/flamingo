// Near miss: rejected requests are recorded too, so a burst keeps the client locked out longer.
export function admit(timestamps: readonly number[], limit: number, windowMs: number): boolean[] {
  const seen: number[] = [];
  let head = 0;
  return timestamps.map((t) => {
    while (head < seen.length && (seen[head] as number) <= t - windowMs) head += 1;
    const ok = seen.length - head < limit;
    seen.push(t);
    return ok;
  });
}
