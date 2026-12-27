import { z } from 'zod';
import { fields } from '../record/report/columns.ts';
import { GIB } from '../record/report/shared.ts';
import type { BenchRun } from './index.ts';

const bytes = z.number().int().nonnegative().nullable();
const measuredRow = z.strictObject({
  workload: z.string(),
  status: z.enum(['valid', 'INVALID']),
  reasons: z.array(z.string()),
  /** The short record id, as the report prints it. */
  id: z.string(),
  median: z.number(),
  unit: z.string(),
  spreadPct: z.number(),
  /** Null when no sample was taken. */
  peakBytes: bytes,
  /** Null when no cap was in force. */
  capBytes: bytes,
  /** The cap minus the peak: negative above the cap, null without a cap or a peak. */
  headroomBytes: z.number().int().nullable(),
  path: z.string(),
});
const lostRow = z.strictObject({
  workload: z.string(),
  status: z.literal('no-result'),
  reasons: z.array(z.string()),
  phase: z.string(),
  path: z.string(),
});

/** What `memfit bench --json` prints for one measured run. */
export const runSummarySchema = z.strictObject({
  rows: z.array(z.discriminatedUnion('status', [measuredRow, lostRow])),
  /** Workloads that do not fit the context size. */
  skipped: z.array(z.string()),
});
export type RunSummary = z.infer<typeof runSummarySchema>;

/** The final values of a run: its records first, then the workloads without a result. */
export function summarizeRun(run: BenchRun): RunSummary {
  return runSummarySchema.parse({
    rows: [
      ...run.records.map((record, index) => {
        const row = fields(record);
        return {
          workload: row.workload,
          status: record.validity.status,
          reasons: record.validity.reasons,
          id: row.id,
          median: row.median,
          unit: row.unit,
          spreadPct: row.spreadPct,
          peakBytes: row.peakCp6Bytes,
          capBytes: row.capBytes,
          headroomBytes: row.headroomBytes,
          path: run.paths[index] ?? '',
        };
      }),
      ...run.failures.map(({ document, path }) => ({
        workload: document.configuration.workload,
        status: 'no-result',
        reasons: document.reasons,
        phase: document.phase,
        path,
      })),
    ],
    skipped: run.skipped,
  });
}

const gib = (value: number | null, missing: string) =>
  value === null ? missing : `${(value / GIB).toFixed(3)} GiB`;

/** One line per workload, then its memory and every reason on indented lines. */
export function formatRunSummary(summary: RunSummary): string {
  const lines = summary.rows.flatMap((row) => {
    if (row.status === 'no-result') {
      const [first = '', ...rest] = row.reasons;
      return [
        `${row.workload}  no result  ${first}  ${row.path}`,
        ...rest.map((reason) => `  - ${reason}`),
      ];
    }
    return [
      `${row.workload}  median ${row.median} ${row.unit}  spread ${row.spreadPct} %  ` +
        `${row.status}  ${row.path}`,
      `  peak ${gib(row.peakBytes, 'not recorded')}  cap ${gib(row.capBytes, 'none')}  ` +
        `headroom ${gib(row.headroomBytes, 'unknown')}`,
      ...row.reasons.map((reason) => `  - ${reason}`),
    ];
  });
  return lines.map((line) => `${line}\n`).join('');
}
