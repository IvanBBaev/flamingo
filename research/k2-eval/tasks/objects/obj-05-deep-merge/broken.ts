// Near miss: an undefined override value is not ignored; it overwrites or adds the key.
function isPlain(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function deepMerge(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const key of Object.keys(override)) {
    const next = override[key];
    const prev = out[key];
    out[key] = isPlain(prev) && isPlain(next) ? deepMerge(prev, next) : next;
  }
  return out;
}
