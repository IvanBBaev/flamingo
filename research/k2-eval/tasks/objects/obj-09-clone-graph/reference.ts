function isPlain(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function cloneGraph<T>(value: T): T {
  const copies = new Map<object, object>();
  const pending: [object, object][] = [];

  const copyOf = (original: unknown): unknown => {
    if (original === null || typeof original !== 'object') return original;
    const known = copies.get(original);
    if (known !== undefined) return known;
    let copy: object;
    if (Array.isArray(original)) copy = new Array<unknown>(original.length);
    else if (original instanceof Date) copy = new Date(original.getTime());
    else if (original instanceof Map) copy = new Map();
    else if (original instanceof Set) copy = new Set();
    else if (isPlain(original)) copy = Object.create(Object.getPrototypeOf(original)) as object;
    else return original;
    copies.set(original, copy);
    pending.push([original, copy]);
    return copy;
  };

  const result = copyOf(value);
  for (let job = pending.pop(); job !== undefined; job = pending.pop()) {
    const [original, copy] = job;
    if (original instanceof Map && copy instanceof Map) {
      for (const [k, v] of original) copy.set(copyOf(k), copyOf(v));
    } else if (original instanceof Set && copy instanceof Set) {
      for (const item of original) copy.add(copyOf(item));
    } else if (!(original instanceof Date)) {
      const source = original as Record<string, unknown>;
      const target = copy as Record<string, unknown>;
      for (const key of Object.keys(source)) target[key] = copyOf(source[key]);
    }
  }
  return result as T;
}
