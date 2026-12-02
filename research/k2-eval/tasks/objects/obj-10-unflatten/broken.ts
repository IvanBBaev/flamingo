// Near miss: any all-digit segment counts as an array index, so '01' creates an array slot.
const INDEX = /^\d+$/;

type Container = Record<string, unknown> | unknown[];

function splitKey(key: string): string[] {
  const segments: string[] = [];
  let current = '';
  for (let i = 0; i < key.length; i += 1) {
    const ch = key[i];
    if (ch === '\\') {
      const next = key[i + 1];
      if (next !== '.' && next !== '\\') throw new Error(`bad escape in key ${key}`);
      current += next;
      i += 1;
    } else if (ch === '.') {
      segments.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  segments.push(current);
  if (segments.some((s) => s === '')) throw new Error(`empty segment in key ${key}`);
  return segments;
}

const isContainer = (v: unknown, made: Set<unknown>): v is Container => made.has(v);

export function unflatten(flat: Record<string, unknown>): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const made = new Set<unknown>([root]);
  const arrays: unknown[][] = [];
  const slot = (container: Container, segment: string, key: string): string => {
    if (Array.isArray(container) && !INDEX.test(segment)) {
      throw new Error(`non-index segment ${segment} in array at ${key}`);
    }
    return segment;
  };
  const has = (container: Container, segment: string): boolean =>
    Object.prototype.hasOwnProperty.call(container, segment);

  for (const key of Object.keys(flat)) {
    const segments = splitKey(key);
    let node: Container = root;
    segments.forEach((segment, i) => {
      const box = node as Record<string, unknown>;
      const name = slot(node, segment, key);
      if (i === segments.length - 1) {
        if (has(node, name)) throw new Error(`conflict at ${key}`);
        box[name] = flat[key];
        return;
      }
      if (!has(node, name)) {
        const nextSegment = segments[i + 1] ?? '';
        const fresh: Container = INDEX.test(nextSegment) ? [] : {};
        if (Array.isArray(fresh)) arrays.push(fresh);
        made.add(fresh);
        box[name] = fresh;
      }
      const child = box[name];
      if (!isContainer(child, made)) throw new Error(`conflict at ${key}`);
      node = child;
    });
  }
  for (const array of arrays) {
    for (let i = 0; i < array.length; i += 1) {
      if (!(i in array)) throw new Error(`array has a gap at index ${i}`);
    }
  }
  return root;
}
