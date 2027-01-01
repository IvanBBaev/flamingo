import type { BenchFailure, BenchRecord } from '@memfit/contracts';
import { distribution } from '../workloads/statistics.ts';
import { comparisonKey } from '../phases/validity/index.ts';
import { cells, COLUMNS, fields, type Row } from './report/columns.ts';
import { evidence, evidenceMarkdown, type Evidence } from './report/evidence.ts';
import { didNotFitMarkdown, failureFields } from './report/did-not-fit.ts';
import { k1Markdown, k1Prefill4k, k1Table } from './report/k1.ts';
import { missedPeaks, missedPeaksMarkdown } from './report/missed-peak.ts';
import { SKIPPED_KINDS, type SkippedFile, type SkippedKind } from './report/read.ts';
import { sortRows, type ReportFilter } from './report/select.ts';
import { byId, groups, short, table } from './report/shared.ts';
import { thresholdResults, thresholdsMarkdown, type Thresholds } from './report/thresholds.ts';

export * from './report/compare.ts';
export * from './report/read.ts';
export * from './report/record.ts';
export * from './report/select.ts';
export type { FailureRow } from './report/did-not-fit.ts';
export { DEFAULT_CONTEXT } from './report/columns.ts';
export {
  parseThresholds,
  readThresholds,
  type ThresholdCheck,
  type Thresholds,
} from './report/thresholds.ts';

/** A reason without the numbers it measured, so that equal causes count as one. */
const reasonKind = (reason: string) => reason.replace(/(?<![\w.])\d+(?:\.\d+)*(?![\w.]*\w)/g, 'N');

/** How many INVALID rows give each reason, most frequent first. A row can give several. */
function countReasons(rows: readonly BenchRecord[]) {
  const counts = new Map<string, number>();
  for (const r of rows)
    for (const reason of new Set(r.validity.reasons.map(reasonKind)))
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts]
    .map(([reason, count]) => ({ reason, rows: count }))
    .sort((a, b) => b.rows - a.rows || (a.reason < b.reason ? -1 : 1));
}

export type ReportOptions = {
  readonly filter?: ReportFilter;
  /** A name of `REPORT_COLUMNS`; without it the rows are sorted by id. */
  readonly sort?: string;
  /** The files `readReportInputs` skipped, to be counted in the report. */
  readonly skipped?: readonly SkippedFile[];
  /** Failure documents: listed as rows that did not fit, never counted as records. */
  readonly failures?: readonly BenchFailure[];
  /** Checks for the valid rows; the report then carries `thresholds.pass`. */
  readonly thresholds?: Thresholds;
};

export function makeReport(
  records: readonly BenchRecord[],
  k1 = false,
  { filter = {}, sort = 'id', skipped, failures = [], thresholds }: ReportOptions = {},
) {
  // The status only hides rows: the share and the reasons of INVALID rows keep their base.
  const rows = [...records]
    .sort(byId)
    .filter(
      (r) =>
        (filter.recipe === undefined || r.engine.recipeId === filter.recipe) &&
        (filter.workload === undefined || r.workload.name === filter.workload),
    );
  const valid = rows.filter((r) => r.validity.status === 'valid');
  const invalid = rows.filter((r) => r.validity.status === 'INVALID');
  const shown = {
    valid: filter.status === 'INVALID' ? [] : valid,
    invalid: filter.status === 'valid' ? [] : invalid,
  };
  // A failure is neither valid nor INVALID, so a filter on the status leaves it out.
  const didNotFit = [...failures]
    .sort(byId)
    .filter(
      (f) =>
        filter.status === undefined &&
        (filter.recipe === undefined || f.engine.recipeId === filter.recipe) &&
        (filter.workload === undefined || f.configuration.workload === filter.workload),
    )
    .map(failureFields);
  const missed = missedPeaks(shown.invalid);
  // Display IDs can repeat. Keep evidence attached to the row as the tables are sorted.
  const evidenceOf = new Map<Row, Evidence>();
  function withEvidence<T extends Row>(record: BenchRecord, row: T): T {
    evidenceOf.set(row, evidence(record));
    return row;
  }
  const validRows = sortRows(
    shown.valid.map((r) => withEvidence(r, fields(r))),
    sort,
  );
  const invalidRows = sortRows(
    shown.invalid.map((r) => withEvidence(r, { ...fields(r), reasons: r.validity.reasons })),
    sort,
  );
  return {
    runs: [...groups(shown.valid, (r) => [comparisonKey(r)]).values()].map((group) => {
      const unique = [...new Map(group.map((r) => [r.executionId ?? r.id, r])).values()];
      return {
        id: short(unique[0]!),
        workload: unique[0]!.workload.name,
        unit: unique[0]!.results.unit,
        ...distribution(unique.map((r) => r.results.median)),
      };
    }),
    failureRate: rows.length ? invalid.length / rows.length : null,
    invalidByReason: countReasons(invalid),
    ...(Object.keys(filter).length > 0
      ? {
          filter: {
            ...filter,
            shown: shown.valid.length + shown.invalid.length,
            records: records.length,
          },
        }
      : {}),
    ...(skipped ? { skipped: countSkipped(skipped) } : {}),
    valid: validRows,
    invalid: invalidRows,
    /** One block per row, in the order of the tables. */
    evidence: [...validRows, ...invalidRows].map((row) => evidenceOf.get(row)!),
    ...(didNotFit.length > 0 ? { didNotFit } : {}),
    ...(missed.length > 0 ? { missedPeaks: missed } : {}),
    ...(k1 ? { k1: k1Table(valid), k1Prefill4k: k1Prefill4k(valid) } : {}),
    ...(thresholds ? { thresholds: thresholdResults(valid, thresholds) } : {}),
  };
}

function countSkipped(files: readonly SkippedFile[]) {
  const count = (kind: SkippedKind) => files.filter((f) => f.kind === kind).length;
  return {
    total: files.length,
    failure: count('failure'),
    journal: count('journal'),
    other: count('other'),
  } satisfies Record<SkippedKind | 'total', number>;
}

const SKIPPED_TEXT: Record<SkippedKind, string> = {
  failure: 'failure documents',
  journal: 'matrix journals',
  other: 'other',
};

export function reportMarkdown(report: ReturnType<typeof makeReport>) {
  const headers = COLUMNS.map((c) => c.header);
  const parts = [
    'Invalid records: ' +
      (report.failureRate === null ? 'unknown' : (report.failureRate * 100).toFixed(1) + '%'),
  ];
  const { filter, skipped } = report;
  if (filter) {
    const { shown, records, ...keys } = filter;
    const text = Object.entries(keys).map(([key, value]) => `${key}=${value}`);
    parts.push(`Filter ${text.join(',')}: ${shown} of ${records} records shown`);
  }
  if (skipped)
    parts.push(
      `Skipped JSON files that are not bench records: ${skipped.total}` +
        (skipped.total === 0
          ? ''
          : ` (${SKIPPED_KINDS.filter((kind) => skipped[kind] > 0)
              .map((kind) => `${SKIPPED_TEXT[kind]}: ${skipped[kind]}`)
              .join(', ')})`),
    );
  parts.push('## Valid', table(headers, report.valid.map(cells)));
  if (report.runs.some((group) => group.n > 1))
    parts.push(
      '## Repeated configurations',
      table(
        [
          'Example ID',
          'Workload',
          'Runs',
          'Median',
          'Unit',
          'Run variance',
          'MAD',
          'Median 95% CI',
        ],
        report.runs
          .filter((r) => r.n > 1)
          .map((r) => [
            r.id,
            r.workload,
            r.n,
            r.median,
            r.unit,
            r.variance,
            r.mad,
            r.median95 ? [r.median95.low, r.median95.high].join('–') : '?',
          ]),
      ),
    );
  parts.push(
    'Intervals assume independent observations and a fixed sample size. A question mark indicates insufficient or missing data. ' +
      'Footprint is the memory of the engine processes; the CP6 peak adds the resident pages of the model file.',
  );
  if (report.invalid.length)
    parts.push(
      '## INVALID',
      table(
        [...headers, 'Reasons'],
        report.invalid.map((r) => [...cells(r), r.reasons.join('; ')]),
      ),
    );
  if (report.invalidByReason.length)
    parts.push(
      '## INVALID by reason',
      'A record can have several reasons. N stands for a number.',
      table(
        ['Reason', 'Records'],
        report.invalidByReason.map((r) => [r.reason, r.rows]),
      ),
    );
  if (report.evidence.length) parts.push(...evidenceMarkdown(report.evidence));
  if (report.missedPeaks) parts.push(...missedPeaksMarkdown(report.missedPeaks));
  if (report.didNotFit) parts.push(...didNotFitMarkdown(report.didNotFit));
  if (report.k1) parts.push(...k1Markdown(report.k1, report.k1Prefill4k ?? []));
  if (report.thresholds) parts.push(thresholdsMarkdown(report.thresholds));
  return parts.join('\n\n') + '\n';
}
