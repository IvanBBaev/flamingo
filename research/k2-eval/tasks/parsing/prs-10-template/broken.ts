// Near miss: filters are applied right to left instead of left to right.
const SEGMENT = /^(?:[A-Za-z_][A-Za-z0-9_]*|\d+)$/;

const FILTERS: Record<string, (text: string) => string> = {
  upper: (t) => t.toUpperCase(),
  lower: (t) => t.toLowerCase(),
  trim: (t) => t.trim(),
  first: (t) => t.slice(0, 1),
  length: (t) => String(t.length),
};

function toText(value: unknown): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function lookup(data: Record<string, unknown>, path: string): unknown {
  const segments = path.split('.');
  if (!segments.every((s) => SEGMENT.test(s))) throw new Error(`invalid path: ${path}`);
  let current: unknown = data;
  for (const segment of segments) {
    if (
      current === null ||
      typeof current !== 'object' ||
      !Object.prototype.hasOwnProperty.call(current, segment)
    ) {
      throw new Error(`missing value: ${path}`);
    }
    current = (current as Record<string, unknown>)[segment];
  }
  if (current === undefined) throw new Error(`missing value: ${path}`);
  return current;
}

export function render(template: string, data: Record<string, unknown>): string {
  let out = '';
  let i = 0;
  while (i < template.length) {
    if (template.startsWith('\\{{', i)) {
      out += '{{';
      i += 3;
      continue;
    }
    if (template.startsWith('{{', i)) {
      const end = template.indexOf('}}', i + 2);
      if (end < 0) throw new Error(`unclosed placeholder at ${i}`);
      const [rawPath = '', ...filters] = template.slice(i + 2, end).split('|');
      const path = rawPath.trim();
      let text = toText(lookup(data, path));
      for (const rawName of [...filters].reverse()) {
        const filter = FILTERS[rawName.trim()];
        if (!filter || !Object.prototype.hasOwnProperty.call(FILTERS, rawName.trim())) {
          throw new Error(`unknown filter: ${rawName.trim()}`);
        }
        text = filter(text);
      }
      out += text;
      i = end + 2;
      continue;
    }
    out += template[i];
    i += 1;
  }
  return out;
}
