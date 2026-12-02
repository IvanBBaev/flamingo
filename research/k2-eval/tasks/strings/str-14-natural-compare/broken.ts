// Near miss: compares text chunks case-sensitively.
function chunks(text: string): string[] {
  return text.match(/\d+|\D+/g) ?? [];
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareDigits(a: string, b: string): number {
  const x = a.replace(/^0+/, '');
  const y = b.replace(/^0+/, '');
  return x.length !== y.length ? x.length - y.length : compareCodeUnits(x, y);
}

export function naturalCompare(a: string, b: string): number {
  const left = chunks(a);
  const right = chunks(b);
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i += 1) {
    const x = left[i] ?? '';
    const y = right[i] ?? '';
    const xDigit = /^\d/.test(x);
    const yDigit = /^\d/.test(y);
    let order: number;
    if (xDigit && yDigit) order = compareDigits(x, y);
    else if (xDigit !== yDigit) order = xDigit ? -1 : 1;
    else order = compareCodeUnits(x, y);
    if (order !== 0) return order;
  }
  if (left.length !== right.length) return left.length - right.length;
  return compareCodeUnits(a, b);
}
