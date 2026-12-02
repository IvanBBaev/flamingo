function isPlain(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function flattenKeys(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const walk = (node: Record<string, unknown>, prefix: string): void => {
    for (const key of Object.keys(node)) {
      const value = node[key];
      const path = prefix === '' ? key : `${prefix}.${key}`;
      if (isPlain(value) && Object.keys(value).length > 0) walk(value, path);
      else out[path] = isPlain(value) ? {} : value;
    }
  };
  walk(input, '');
  return out;
}
