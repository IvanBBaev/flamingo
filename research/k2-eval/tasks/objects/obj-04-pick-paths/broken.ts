// Near miss: missing paths are not skipped; they create their keys with undefined values.
const has = (obj: unknown, key: string): boolean =>
  obj !== null && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);

export function pickPaths(
  input: Record<string, unknown>,
  paths: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const path of paths) {
    const keys = path.split('.');
    let current: unknown = input;
    let present = true;
    for (const key of keys) {
      if (!has(current, key)) {
        present = false;
        break;
      }
      current = (current as Record<string, unknown>)[key];
    }
    if (!present) current = undefined;
    let target = out;
    keys.forEach((key, index) => {
      if (index === keys.length - 1) {
        target[key] = current;
        return;
      }
      if (!has(target, key)) target[key] = {};
      target = target[key] as Record<string, unknown>;
    });
  }
  return out;
}
