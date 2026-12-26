import { benchWorkloadNameSchema, type BenchRecord } from '@memfit/contracts';
import { COLUMNS, type Row } from './columns.ts';

/** The rows a report shows; an absent key takes every row. */
export type ReportFilter = {
  readonly recipe?: string;
  readonly workload?: BenchRecord['workload']['name'];
  readonly status?: BenchRecord['validity']['status'];
};

/** The names `--sort` takes. */
export const REPORT_COLUMNS: readonly string[] = COLUMNS.map((c) => c.name);

/** Parses `recipe=…,workload=…,status=…`. Throws on an unknown or repeated key or value. */
export function parseReportFilter(text: string): ReportFilter {
  const filter: { -readonly [K in keyof ReportFilter]: ReportFilter[K] } = {};
  for (const part of text.split(',')) {
    const at = part.indexOf('=');
    const key = part.slice(0, Math.max(at, 0)).trim();
    const value = part.slice(at + 1).trim();
    if (at < 0 || value === '') throw new Error(`invalid filter "${part}": expected key=value`);
    if (key !== 'recipe' && key !== 'workload' && key !== 'status')
      throw new Error(`unknown filter "${key}": use recipe, workload or status`);
    if (filter[key] !== undefined) throw new Error(`filter "${key}" given twice`);
    if (key === 'recipe') filter.recipe = value;
    else if (key === 'workload') {
      const workload = benchWorkloadNameSchema.options.find((name) => name === value);
      if (!workload)
        throw new Error(
          `unknown workload "${value}": use ${benchWorkloadNameSchema.options.join(', ')}`,
        );
      filter.workload = workload;
    } else {
      const status = (['valid', 'INVALID'] as const).find(
        (name) => name.toLowerCase() === value.toLowerCase(),
      );
      if (!status) throw new Error(`unknown status "${value}": use valid or INVALID`);
      filter.status = status;
    }
  }
  return filter;
}

/** Orders rows by a column, smallest first, rows without the value last; ties keep their order. */
export function sortRows<T extends Row>(rows: readonly T[], name: string): T[] {
  const column = COLUMNS.find((c) => c.name === name);
  if (!column) throw new Error(`unknown column "${name}": use ${REPORT_COLUMNS.join(', ')}`);
  return [...rows].sort((left, right) => {
    const a = column.value(left);
    const b = column.value(right);
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    return a < b ? -1 : a > b ? 1 : 0;
  });
}
