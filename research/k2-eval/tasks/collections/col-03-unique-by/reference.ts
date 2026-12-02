export function uniqueBy<T>(
  items: readonly T[],
  keyOf: (item: T) => unknown,
  keep: 'first' | 'last',
): T[] {
  const chosen = new Map<unknown, number>();
  items.forEach((item, index) => {
    const key = keyOf(item);
    if (keep === 'last' || !chosen.has(key)) chosen.set(key, index);
  });
  return [...chosen.values()].sort((a, b) => a - b).map((index) => items[index] as T);
}
