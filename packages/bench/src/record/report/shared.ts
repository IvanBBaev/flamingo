import type { BenchRecord } from '@memfit/contracts';

export const GIB = 2 ** 30;
type WithId = Pick<BenchRecord, 'id'>;
export const byId = (a: WithId, b: WithId) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const short = (r: WithId) => r.id.slice(0, 12);

export function groups(rows: readonly BenchRecord[], key: (r: BenchRecord) => unknown[]) {
  const map = new Map<string, BenchRecord[]>();
  for (const r of rows) {
    const k = JSON.stringify(key(r));
    const values = map.get(k) ?? [];
    values.push(r);
    map.set(k, values);
  }
  return map;
}

export function table(headers: string[], rows: unknown[][]) {
  const line = (values: unknown[]) =>
    '| ' +
    values
      .map((v) =>
        String(v)
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('|', '&#124;')
          .replace(/[\r\n]+/g, ' '),
      )
      .join(' | ') +
    ' |';
  return [line(headers), line(headers.map(() => '---')), ...rows.map(line)].join('\n');
}
