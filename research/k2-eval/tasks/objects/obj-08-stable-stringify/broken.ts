// Near miss: keys are sorted only at the top level; nested objects keep insertion order.
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return JSON.stringify(value);
  }
  const source = value as Record<string, unknown> & { toJSON?: unknown };
  if (typeof source.toJSON === 'function') return JSON.stringify(value);
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) sorted[key] = source[key];
  return JSON.stringify(sorted);
}
