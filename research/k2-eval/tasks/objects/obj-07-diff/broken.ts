// Near miss: surplus array elements are removed in ascending index order.
export type Path = (string | number)[];
export type Op =
  | { op: 'add'; path: Path; value: unknown }
  | { op: 'remove'; path: Path }
  | { op: 'replace'; path: Path; value: unknown };

type Obj = Record<string, unknown>;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function compare(x: unknown, y: unknown, path: Path, out: Op[]): void {
  if (isObject(x) && isObject(y)) {
    const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])].sort();
    for (const key of keys) {
      const inX = Object.prototype.hasOwnProperty.call(x, key);
      const inY = Object.prototype.hasOwnProperty.call(y, key);
      if (inX && inY) compare(x[key], y[key], [...path, key], out);
      else if (inX) out.push({ op: 'remove', path: [...path, key] });
      else out.push({ op: 'add', path: [...path, key], value: y[key] });
    }
    return;
  }
  if (Array.isArray(x) && Array.isArray(y)) {
    const n = Math.min(x.length, y.length);
    for (let i = 0; i < n; i += 1) compare(x[i], y[i], [...path, i], out);
    for (let i = n; i < y.length; i += 1) out.push({ op: 'add', path: [...path, i], value: y[i] });
    for (let i = n; i < x.length; i += 1) out.push({ op: 'remove', path: [...path, i] });
    return;
  }
  if (x !== y) out.push({ op: 'replace', path, value: y });
}

export function diff(before: unknown, after: unknown): Op[] {
  const out: Op[] = [];
  compare(before, after, [], out);
  return out;
}
