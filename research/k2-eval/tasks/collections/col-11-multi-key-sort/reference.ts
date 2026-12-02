export type SortKey = {
  readonly path: string;
  readonly dir: 'asc' | 'desc';
  readonly nulls: 'first' | 'last';
};

type Value = number | string | null;

function resolve(row: object, path: string): Value {
  let value: unknown = row;
  for (const part of path.split('.')) {
    if (value === null || typeof value !== 'object') return null;
    value = (value as Record<string, unknown>)[part];
  }
  return value === undefined || value === null ? null : (value as number | string);
}

export function sortRows<R extends object>(rows: readonly R[], keys: readonly SortKey[]): R[] {
  const table = rows.map((row, index) => ({
    row,
    index,
    values: keys.map((key) => resolve(row, key.path)),
  }));
  keys.forEach((key, k) => {
    const types = new Set(
      table
        .map((entry) => entry.values[k])
        .filter((v) => v !== null)
        .map((v) => typeof v),
    );
    if (types.size > 1) throw new TypeError(`mixed value types for key ${key.path}`);
  });
  table.sort((a, b) => {
    for (let k = 0; k < keys.length; k += 1) {
      const key = keys[k] as SortKey;
      const x = a.values[k] ?? null;
      const y = b.values[k] ?? null;
      if (x === null && y === null) continue;
      if (x === null) return key.nulls === 'first' ? -1 : 1;
      if (y === null) return key.nulls === 'first' ? 1 : -1;
      if (x === y) continue;
      const order = x < y ? -1 : 1;
      return key.dir === 'asc' ? order : -order;
    }
    return a.index - b.index;
  });
  return table.map((entry) => entry.row);
}
