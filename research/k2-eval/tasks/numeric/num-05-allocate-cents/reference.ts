export function allocate(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0 || sum === 0) throw new RangeError('weights must not all be zero');
  const parts = weights.map((w) => Math.floor((totalCents * w) / sum));
  let missing = totalCents - parts.reduce((a, b) => a + b, 0);
  const order = weights
    .map((w, index) => ({ index, remainder: (totalCents * w) % sum }))
    .sort((x, y) => y.remainder - x.remainder || x.index - y.index);
  for (const { index } of order) {
    if (missing === 0) break;
    parts[index] = (parts[index] ?? 0) + 1;
    missing -= 1;
  }
  return parts;
}
