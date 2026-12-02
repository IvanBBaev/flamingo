// Near miss: for 'last' the kept record takes the slot where its key first appeared.
export function uniqueBy<T>(
  items: readonly T[],
  keyOf: (item: T) => unknown,
  keep: 'first' | 'last',
): T[] {
  const chosen = new Map<unknown, T>();
  for (const item of items) {
    const key = keyOf(item);
    if (keep === 'last' || !chosen.has(key)) chosen.set(key, item);
  }
  return [...chosen.values()];
}
