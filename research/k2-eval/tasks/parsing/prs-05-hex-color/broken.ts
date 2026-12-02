// Near miss: expands a short-form digit d to d * 16 (d0) instead of repeating it (dd).
export function parseHexColor(hex: string): { r: number; g: number; b: number; a: number } {
  if (!/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hex)) {
    throw new Error(`invalid colour: ${hex}`);
  }
  let digits = hex.slice(1);
  if (digits.length <= 4) digits = [...digits].map((d) => `${d}0`).join('');
  const byte = (index: number): number => parseInt(digits.slice(index * 2, index * 2 + 2), 16);
  return { r: byte(0), g: byte(1), b: byte(2), a: digits.length === 8 ? byte(3) / 255 : 1 };
}
