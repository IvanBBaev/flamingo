import { stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  COMPARE_TOLERANCES,
  COMPARISONS,
  compareMarkdown,
  compareRecords,
  REPORT_COLUMNS,
  defaultParityStoreDir,
  makeReport,
  parseReportFilter,
  readReportInputs,
  readThresholds,
  recordMarkdown,
  reportMarkdown,
} from '@memfit/bench';
import { EXIT, type CliIo, type ExitCode } from '../command.ts';
import { PARITY_STORE_USAGE, isParityStore, runParityStore } from './bench-report-parity.ts';

/** The usage lines of `memfit bench --report` and `--compare`, part of `BENCH_USAGE`. */
export const BENCH_REPORT_USAGE: readonly string[] = [
  '  --report <paths...>  Verify records and print a Markdown report; directories are read with',
  '                     their subdirectories, and one record file is printed in full',
  '  --filter <k=v,...>  Rows of the report: recipe=<id>, workload=<name>, status=valid|INVALID',
  '  --sort <column>    Order of the report rows, smallest first (default id); an unknown',
  '                     column lists the names',
  '  --k1               Include K1 performance thresholds in the report',
  '  --thresholds <file>  Check the report against a JSON list of {"workload", "statistic":',
  '                     "median"|"min", "comparison": ">="|"<=", "value"}, or against',
  '                     {"checks": [...], "peakCapGib": 8}; exits 1 when a check fails or',
  '                     has no row',
  '  --compare <a> <b>  Compare records or directories',
  '  --comparison <mode>  strict (default), cross-build, cross-machine, cross-budget,',
  '                     cross-engine (another recipe, the same model file) or cross-quant',
  '                     (another file of the same model, the same engine build); a run that',
  '                     did not fit fails its pair',
  '  --tolerance <pct>  Largest change of the result, and growth of a latency, in a comparison',
  `                     (default ${COMPARE_TOLERANCES.resultPct})`,
  `  --memory-tolerance <pct>  Largest growth of the memory peak (default ${COMPARE_TOLERANCES.memoryPct}, provisional)`,
  ...PARITY_STORE_USAGE,
];

/** Whether `memfit bench` was asked to read stored results instead of measuring. */
export function isBenchReport(args: readonly string[]): boolean {
  return args.includes('--report') || args.includes('--compare') || isParityStore(args);
}

/** A nonnegative percentage, `fallback` when the flag is absent, null when it is not one. */
function percent(value: string | undefined, fallback: number): number | null {
  if (value === undefined) return fallback;
  const pct = value.trim() === '' ? NaN : Number(value);
  return Number.isFinite(pct) && pct >= 0 ? pct : null;
}

/** A damaged failure document says that a run did not fit, but not which one. */
function warnUnreadable(paths: readonly string[], io: CliIo): void {
  for (const path of paths) io.stderr(`memfit bench: damaged failure document ${path}\n`);
}

/** `memfit bench --report`, `--compare` and the parity store: never starts an engine. */
export async function runBenchReport(
  args: readonly string[],
  io: CliIo,
  parityDir: string = defaultParityStoreDir(),
): Promise<ExitCode> {
  if (isParityStore(args)) return runParityStore(args, io, parityDir);
  let request;
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        report: { type: 'boolean' },
        compare: { type: 'boolean' },
        k1: { type: 'boolean' },
        json: { type: 'boolean' },
        tolerance: { type: 'string' },
        'memory-tolerance': { type: 'string' },
        comparison: { type: 'string' },
        filter: { type: 'string', multiple: true },
        sort: { type: 'string' },
        thresholds: { type: 'string' },
      },
    });
    if (values.report && values.compare) throw new Error('choose one report mode');
    if (values.report && (!positionals.length || values.tolerance !== undefined))
      throw new Error('--report requires input paths and does not take --tolerance');
    if (values.report && values['memory-tolerance'] !== undefined)
      throw new Error('--report does not take --memory-tolerance');
    if (!values.report && (values.filter || values.sort !== undefined))
      throw new Error('--filter and --sort require --report');
    if (!values.report && values.thresholds !== undefined)
      throw new Error('--thresholds requires --report');
    const filter = values.filter && parseReportFilter(values.filter.join(','));
    if (values.sort !== undefined && !REPORT_COLUMNS.includes(values.sort))
      throw new Error(`unknown column "${values.sort}": use ${REPORT_COLUMNS.join(', ')}`);
    const tolerance = percent(values.tolerance, COMPARE_TOLERANCES.resultPct);
    const memoryTolerance = percent(values['memory-tolerance'], COMPARE_TOLERANCES.memoryPct);
    if (
      values.compare &&
      (positionals.length !== 2 || values.k1 || tolerance === null || memoryTolerance === null)
    )
      throw new Error('--compare requires two paths and nonnegative tolerances');
    const comparison = COMPARISONS.find((m) => m === (values.comparison ?? 'strict'));
    if (!comparison || (values.report && values.comparison))
      throw new Error('invalid comparison mode');
    request = {
      values,
      thresholds:
        values.thresholds === undefined ? undefined : await readThresholds(values.thresholds),
      filter,
      positionals,
      comparison,
      tolerance: tolerance ?? undefined,
      memoryTolerance: memoryTolerance ?? undefined,
    };
  } catch (error) {
    io.stderr('memfit bench: ' + (error as Error).message + '\n');
    return EXIT.usage;
  }
  try {
    const { values, positionals, tolerance, memoryTolerance } = request;
    if (values.report) {
      const { records, skipped, failures, unreadableFailures } =
        await readReportInputs(positionals);
      warnUnreadable(unreadableFailures, io);
      const report = makeReport(records, values.k1, {
        skipped,
        failures,
        ...(request.filter ? { filter: request.filter } : {}),
        ...(values.sort === undefined ? {} : { sort: values.sort }),
        ...(request.thresholds ? { thresholds: request.thresholds } : {}),
      });
      const [path] = positionals;
      const single = positionals.length === 1 && path !== undefined && (await stat(path)).isFile();
      // A record the filter took out is not printed either.
      const record = single && report.valid.length + report.invalid.length > 0 ? records[0] : null;
      if (values.json) io.stdout(JSON.stringify(record ? { ...report, record } : report) + '\n');
      else io.stdout(reportMarkdown(report) + (record ? '\n' + recordMarkdown(record) : ''));
      return report.thresholds?.pass === false ? EXIT.failure : EXIT.ok;
    }
    const before = await readReportInputs([positionals[0]!]);
    const after = await readReportInputs([positionals[1]!]);
    // A failure document is a side of a pair here, not a file that was passed over.
    const skipped = [before, after].reduce(
      (n, side) => n + side.skipped.filter((f) => f.kind !== 'failure').length,
      0,
    );
    for (const side of [before, after]) warnUnreadable(side.unreadableFailures, io);
    if (skipped > 0)
      io.stderr(`memfit bench: skipped ${skipped} JSON files that are not bench records\n`);
    const result = compareRecords(
      before.records,
      after.records,
      tolerance,
      request.comparison,
      memoryTolerance,
      { before: before.failures, after: after.failures },
    );
    io.stdout(values.json ? JSON.stringify(result) + '\n' : compareMarkdown(result));
    return result.pass ? EXIT.ok : EXIT.failure;
  } catch (error) {
    io.stderr('memfit bench: ' + (error as Error).message + '\n');
    return EXIT.failure;
  }
}
