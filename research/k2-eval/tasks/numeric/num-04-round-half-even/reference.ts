export function roundDecimal(value: string, places: number): string {
  const negative = value.startsWith('-');
  const unsigned = negative ? value.slice(1) : value;
  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const padded = fracPart.padEnd(places, '0');
  const kept = BigInt(intPart + padded.slice(0, places));
  const dropped = padded.slice(places);
  let scaled = kept;
  if (dropped.length > 0) {
    const first = dropped.charAt(0);
    const restIsZero = /^0*$/.test(dropped.slice(1));
    if (first > '5' || (first === '5' && !restIsZero)) scaled += 1n;
    else if (first === '5' && kept % 2n === 1n) scaled += 1n;
  }
  const digits = scaled.toString().padStart(places + 1, '0');
  const whole = digits.slice(0, digits.length - places);
  const body = places === 0 ? whole : `${whole}.${digits.slice(digits.length - places)}`;
  return negative && scaled !== 0n ? `-${body}` : body;
}
