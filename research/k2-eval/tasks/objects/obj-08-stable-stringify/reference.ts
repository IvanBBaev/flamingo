type WithToJSON = { toJSON: (key: string) => unknown };

const hasToJSON = (value: unknown): value is WithToJSON =>
  value !== null &&
  typeof value === 'object' &&
  typeof (value as Partial<WithToJSON>).toJSON === 'function';

const skipped = (v: unknown): boolean =>
  v === undefined || typeof v === 'function' || typeof v === 'symbol';

export function stableStringify(value: unknown): string {
  const active = new Set<object>();
  const write = (raw: unknown, key: string): string | undefined => {
    const v = hasToJSON(raw) ? raw.toJSON(key) : raw;
    if (skipped(v)) return undefined;
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (active.has(v)) throw new TypeError('Converting circular structure to JSON');
    active.add(v);
    let text: string;
    if (Array.isArray(v)) {
      const items: unknown[] = v;
      text = `[${items.map((item, i) => write(item, String(i)) ?? 'null').join(',')}]`;
    } else {
      const rec = v as Record<string, unknown>;
      const parts: string[] = [];
      for (const k of Object.keys(rec).sort()) {
        const part = write(rec[k], k);
        if (part !== undefined) parts.push(`${JSON.stringify(k)}:${part}`);
      }
      text = `{${parts.join(',')}}`;
    }
    active.delete(v);
    return text;
  };
  return write(value, '') ?? 'null';
}
