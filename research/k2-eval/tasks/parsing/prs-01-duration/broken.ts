// Near miss: rejects repeated units but accepts units in any order.
const UNIT_SECONDS: Record<string, number> = { d: 86400, h: 3600, m: 60, s: 1 };

export function parseDuration(text: string): number {
  if (!/^(?:\d+[dhms])+$/.test(text)) throw new Error(`invalid duration: ${text}`);
  const seen = new Set<string>();
  let total = 0;
  for (const match of text.matchAll(/(\d+)([dhms])/g)) {
    const unit = match[2] ?? '';
    if (seen.has(unit)) throw new Error(`repeated unit: ${unit}`);
    seen.add(unit);
    total += Number(match[1]) * (UNIT_SECONDS[unit] ?? 0);
  }
  return total;
}
