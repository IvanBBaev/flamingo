import type { BenchRecord } from '@memfit/contracts';
import { distribution } from '../workloads/statistics.ts';
import { comparisonKey } from '../phases/validity/index.ts';
import { budget, cap, cells, COLUMNS, context, fields } from './report/columns.ts';
import { SKIPPED_KINDS, type SkippedFile, type SkippedKind } from './report/read.ts';
import { sortRows, type ReportFilter } from './report/select.ts';
import { byId, GIB, groups, short, table } from './report/shared.ts';

export * from './report/compare.ts';
export * from './report/read.ts';
export * from './report/record.ts';
export * from './report/select.ts';
export { DEFAULT_CONTEXT } from './report/columns.ts';

/**
 * K1 performance thresholds only. Never combine builds, models, host classes or budgets, and
 * never accept a row whose engine version lies outside its recipe's range (P0-30).
 */
function k1Table(rows: BenchRecord[]) {
  const accepted = rows.filter((r) => r.engine.versionCheck !== 'out-of-range');
  const grouped = groups(accepted, (r) => [
    r.engine.recipeId,
    r.engine.version,
    r.model.sha256,
    r.host.macClass,
    r.configuration?.machineSha256,
    r.configuration?.recipeSha256,
    r.configuration?.executableSha256,
    r.configuration?.scripts,
    context(r),
    r.configuration?.capMib,
    r.configuration?.method,
    cap(r),
  ]);
  return [...grouped.values()].map((group) => {
    const first = group[0]!;
    const check = (
      name: BenchRecord['workload']['name'],
      metric: 'min' | 'median',
      threshold: number,
    ) => {
      const candidates = group.filter(
        (r) =>
          r.workload.name === name &&
          r.results.unit === 'tok/s' &&
          (name !== 'prefill-cold-12k' || r.cache.state === 'cold'),
      );
      const worst = candidates.sort((a, b) => a.results[metric] - b.results[metric])[0];
      return worst
        ? {
            id: short(worst),
            value: worst.results[metric],
            pass: worst.results[metric] >= threshold,
          }
        : null;
    };
    const peak = group.reduce((a, b) => (a.memory.peakCp6Bytes >= b.memory.peakCp6Bytes ? a : b));
    const limit = cap(peak);
    const checks = {
      decode8: check('decode-8k', 'median', 15),
      minimum8: check('decode-8k', 'min', 13.5),
      decode32: check('decode-32k', 'median', 10),
      prefill: check('prefill-cold-12k', 'median', 100),
      peak: {
        id: short(peak),
        value: peak.memory.peakCp6Bytes / GIB,
        pass:
          limit === 8 * GIB &&
          peak.memory.peakCp6Bytes <= limit &&
          group.every(
            (r) =>
              r.enforcement.mode === 'enforced' &&
              r.enforcement.wiredVerified &&
              r.memory.source === 'footprint' &&
              r.memory.samples.length >= 2 &&
              r.memory.startupCovered === true &&
              r.memory.quality?.missingSamples === 0 &&
              r.memory.quality.maxGapMs <= 200 &&
              r.memory.quality.polls > 0 &&
              r.memory.quality.residentPolls === r.memory.quality.polls &&
              r.memory.quality.residentMaxGapMs !== undefined &&
              r.memory.quality.residentMaxGapMs <= 200 &&
              (r.enforcement.ballastBytes === 0 || r.memory.quality.ballastVerified === true) &&
              r.memory.samples.every(
                (s) =>
                  s.modelResidentBytes !== null &&
                  s.swapUsedBytes !== null &&
                  s.pressure === 'normal' &&
                  s.compressedBytes !== null,
              ) &&
              r.memory.hz >= 10 &&
              r.memory.residency === 'vmtouch',
          ),
      },
    };
    return {
      recipe: first.engine.recipeId,
      version: first.engine.version,
      model: first.model.sha256.slice(0, 12),
      host: first.host.macClass,
      capBytes: limit,
      checks,
      pass: Object.values(checks).every((c) => c?.pass),
    };
  });
}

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
};

export function makeReport(
  records: readonly BenchRecord[],
  k1 = false,
  { filter = {}, sort = 'id', skipped }: ReportOptions = {},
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
    valid: sortRows(shown.valid.map(fields), sort),
    invalid: sortRows(
      shown.invalid.map((r) => ({ ...fields(r), reasons: r.validity.reasons })),
      sort,
    ),
    ...(k1 ? { k1: k1Table(valid) } : {}),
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
  if (report.k1)
    parts.push(
      '## K1 performance checks',
      table(
        [
          'Recipe',
          'Version',
          'Model',
          'Mac',
          'Cap',
          '8K median ≥15',
          '8K min ≥13.5',
          '32K ≥10',
          'Cold 12K ≥100',
          'CP6 GiB ≤8',
          'Result',
        ],
        report.k1.map((r) => [
          r.recipe,
          r.version,
          r.model,
          r.host,
          budget(r.capBytes),
          ...Object.values(r.checks).map((c) =>
            c ? c.value + ' ' + (c.pass ? 'PASS' : 'FAIL') + ' (' + c.id + ')' : 'missing',
          ),
          r.pass ? 'PASS' : 'FAIL',
        ]),
      ),
    );
  return parts.join('\n\n') + '\n';
}
