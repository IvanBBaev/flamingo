// Near miss: only the current ancestors are remembered, so cycles work but an object reached
// through two different paths is cloned twice.
function isPlain(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function cloneGraph<T>(value: T): T {
  type Frame = { original: object; copy: object; keys: unknown[]; index: number };
  const ancestors = new Map<object, object>();
  const stack: Frame[] = [];

  const start = (original: unknown): { copy: unknown; frame?: Frame } => {
    if (original === null || typeof original !== 'object') return { copy: original };
    const seen = ancestors.get(original);
    if (seen !== undefined) return { copy: seen };
    if (original instanceof Date) return { copy: new Date(original.getTime()) };
    let copy: object;
    let keys: unknown[];
    if (Array.isArray(original)) {
      copy = new Array<unknown>(original.length);
      keys = original.map((_, i) => i);
    } else if (original instanceof Map) {
      copy = new Map();
      keys = [...original.keys()];
    } else if (original instanceof Set) {
      copy = new Set();
      keys = [...original];
    } else if (isPlain(original)) {
      copy = Object.create(Object.getPrototypeOf(original)) as object;
      keys = Object.keys(original);
    } else {
      return { copy: original };
    }
    ancestors.set(original, copy);
    const frame: Frame = { original, copy, keys, index: 0 };
    stack.push(frame);
    return { copy, frame };
  };

  const store = (frame: Frame, key: unknown, child: unknown): void => {
    const { original, copy } = frame;
    if (original instanceof Map && copy instanceof Map) copy.set(start(key).copy, child);
    else if (original instanceof Set && copy instanceof Set) copy.add(child);
    else (copy as Record<string, unknown>)[String(key)] = child;
  };

  const childOf = (frame: Frame, key: unknown): unknown => {
    const { original } = frame;
    if (original instanceof Map) return original.get(key);
    if (original instanceof Set) return key;
    return (original as Record<string, unknown>)[String(key)];
  };

  const top = start(value);
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame === undefined) break;
    if (frame.index >= frame.keys.length) {
      stack.pop();
      ancestors.delete(frame.original);
      continue;
    }
    const key = frame.keys[frame.index];
    frame.index += 1;
    const next = start(childOf(frame, key));
    store(frame, key, next.copy);
  }
  return top.copy as T;
}
