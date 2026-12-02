// Near miss: groups through string keys, so 1 and '1' (and equal-looking objects) merge.
export function groupBy<T, K>(
  items: Iterable<T>,
  keyOf: (item: T, index: number) => K,
): Map<K, T[]> {
  const buckets = new Map<string, { key: K; items: T[] }>();
  let index = 0;
  for (const item of items) {
    const key = keyOf(item, index);
    index += 1;
    const id = typeof key === 'object' ? JSON.stringify(key) : String(key);
    const bucket = buckets.get(id);
    if (bucket === undefined) buckets.set(id, { key, items: [item] });
    else bucket.items.push(item);
  }
  return new Map([...buckets.values()].map((b) => [b.key, b.items]));
}
