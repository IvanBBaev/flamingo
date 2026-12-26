import type { BenchRecord } from '@memfit/contracts';
import { table } from './shared.ts';

/** Every leaf of a JSON value with its path; a list of plain values stays one leaf. */
function leaves(value: unknown, path: string): [string, string][] {
  if (value === null || typeof value !== 'object')
    return [[path, typeof value === 'string' ? value : JSON.stringify(value)]];
  const entries = Object.entries(value);
  if (
    entries.length === 0 ||
    (Array.isArray(value) && value.every((v) => v === null || typeof v !== 'object'))
  )
    return [[path, JSON.stringify(value)]];
  return entries.flatMap(([key, v]) =>
    v === undefined
      ? []
      : leaves(v, Array.isArray(value) ? `${path}[${key}]` : path === '' ? key : `${path}.${key}`),
  );
}

/** One record in full: its fields as stored, and nothing that is not in it. */
export function recordMarkdown(record: BenchRecord): string {
  const { samples, ...memory } = record.memory;
  const parts = [
    '## Record ' + record.id,
    table(['Field', 'Value'], leaves({ ...record, memory }, '')),
    '### memory.samples',
  ];
  const first = samples[0];
  if (first) {
    const keys = Object.keys(first) as (keyof typeof first)[];
    parts.push(
      table(
        keys,
        samples.map((s) => keys.map((key) => s[key])),
      ),
    );
  } else parts.push('[]');
  return parts.join('\n\n') + '\n';
}
