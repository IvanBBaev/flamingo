import { parseArgs } from 'node:util';
import {
  COMPARE_TOLERANCES,
  COMPARISONS,
  compareMarkdown,
  compareRecords,
  makeReport,
  reportInputs,
  reportMarkdown,
} from '@memfit/bench';
import { EXIT, type CliIo, type ExitCode } from '../command.ts';

/** The usage lines of `memfit bench --report` and `--compare`, part of `BENCH_USAGE`. */
export const BENCH_REPORT_USAGE: readonly string[] = [
  '  --report <paths...>  Verify records and print a Markdown report',
  '  --k1               Include K1 performance thresholds in the report',
  '  --compare <a> <b>  Compare records or directories',
  '  --comparison <mode>  strict (default), cross-build, cross-machine or cross-budget',
  '  --tolerance <pct>  Largest change of the result, and growth of a latency, in a comparison',
  `                     (default ${COMPARE_TOLERANCES.resultPct})`,
  `  --memory-tolerance <pct>  Largest growth of the memory peak (default ${COMPARE_TOLERANCES.memoryPct}, provisional)`,
];

/** Whether `memfit bench` was asked to read records instead of measuring. */
export function isBenchReport(args: readonly string[]): boolean {
  return args.includes('--report') || args.includes('--compare');
}

/** A nonnegative percentage, `fallback` when the flag is absent, null when it is not one. */
function percent(value: string | undefined, fallback: number): number | null {
  if (value === undefined) return fallback;
  const pct = value.trim() === '' ? NaN : Number(value);
  return Number.isFinite(pct) && pct >= 0 ? pct : null;
}

/** `memfit bench --report` and `--compare`: reads records, never starts an engine. */
export async function runBenchReport(args: readonly string[], io: CliIo): Promise<ExitCode> {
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
      },
    });
    if (values.report && values.compare) throw new Error('choose one report mode');
    if (values.report && (!positionals.length || values.tolerance !== undefined))
      throw new Error('--report requires input paths and does not take --tolerance');
    if (values.report && values['memory-tolerance'] !== undefined)
      throw new Error('--report does not take --memory-tolerance');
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
      const report = makeReport(await reportInputs(positionals), values.k1);
      io.stdout(values.json ? JSON.stringify(report) + '\n' : reportMarkdown(report));
      return EXIT.ok;
    }
    const result = compareRecords(
      await reportInputs([positionals[0]!]),
      await reportInputs([positionals[1]!]),
      tolerance,
      request.comparison,
      memoryTolerance,
    );
    io.stdout(values.json ? JSON.stringify(result) + '\n' : compareMarkdown(result));
    return result.pass ? EXIT.ok : EXIT.failure;
  } catch (error) {
    io.stderr('memfit bench: ' + (error as Error).message + '\n');
    return EXIT.failure;
  }
}
