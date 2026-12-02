export function admit(timestamps: readonly number[], limit: number, windowMs: number): boolean[] {
  const accepted: number[] = [];
  let head = 0;
  return timestamps.map((t) => {
    while (head < accepted.length && (accepted[head] as number) <= t - windowMs) head += 1;
    if (accepted.length - head >= limit) return false;
    accepted.push(t);
    return true;
  });
}
