// Near miss: a free slot exactly minLength long is discarded (`>` instead of `>=`).
export function freeSlots(
  busy: readonly (readonly [number, number])[],
  dayStart: number,
  dayEnd: number,
  minLength: number,
): [number, number][] {
  if (dayEnd <= dayStart) return [];
  const blocks = busy
    .map(([s, e]) => [Math.max(s, dayStart), Math.min(e, dayEnd)] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let cursor = dayStart;
  for (const [s, e] of blocks) {
    if (s > cursor && s - cursor > minLength) out.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  if (dayEnd > cursor && dayEnd - cursor > minLength) out.push([cursor, dayEnd]);
  return out;
}
