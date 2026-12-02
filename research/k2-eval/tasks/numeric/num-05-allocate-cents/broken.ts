// Near miss: hands out the missing cents in index order instead of by largest remainder.
export function allocate(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0 || sum === 0) throw new RangeError('weights must not all be zero');
  const parts = weights.map((w) => Math.floor((totalCents * w) / sum));
  let missing = totalCents - parts.reduce((a, b) => a + b, 0);
  for (let index = 0; index < parts.length && missing > 0; index += 1) {
    if (weights[index] === 0) continue;
    parts[index] = (parts[index] ?? 0) + 1;
    missing -= 1;
  }
  return parts;
}
