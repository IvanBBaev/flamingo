// Near miss: takes the sign from the numerator only.
export function toDecimal(numerator: bigint, denominator: bigint): string {
  if (denominator === 0n) throw new RangeError('denominator is zero');
  const negative = numerator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const whole = `${negative ? '-' : ''}${n / d}`;
  let remainder = n % d;
  if (remainder === 0n) return whole;
  const digits: string[] = [];
  const seen = new Map<bigint, number>();
  while (remainder !== 0n && !seen.has(remainder)) {
    seen.set(remainder, digits.length);
    remainder *= 10n;
    digits.push((remainder / d).toString());
    remainder %= d;
  }
  if (remainder === 0n) return `${whole}.${digits.join('')}`;
  const start = seen.get(remainder) ?? 0;
  return `${whole}.${digits.slice(0, start).join('')}(${digits.slice(start).join('')})`;
}
