// Near miss: slice(-tail) returns the whole string when tail is 0.
export function truncateMiddle(text: string, max: number): string {
  if (!Number.isInteger(max) || max < 1) throw new RangeError('max must be an integer >= 1');
  const points = Array.from(text);
  if (points.length <= max) return text;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return `${points.slice(0, head).join('')}…${points.slice(-tail).join('')}`;
}
