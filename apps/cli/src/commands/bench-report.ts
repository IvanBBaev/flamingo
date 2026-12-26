import { parseArgs } from 'node:util';
import {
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
  '  --tolerance <pct>  Maximum absolute delta for comparisons (default 10)',
];

/** Whether `memfit bench` was asked to read records instead of measuring. */
export function isBenchReport(args: readonly string[]): boolean {
  return args.includes('--report') || args.includes('--compare');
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
        comparison: { type: 'string' },
      },
    });
    if (values.report && values.compare) throw new Error('choose one report mode');
    if (values.report && (!positionals.length || values.tolerance !== undefined))
      throw new Error('--report requires input paths and does not take --tolerance');
    const tolerance = Number(values.tolerance ?? 10);
    if (
      values.compare &&
      (positionals.length !== 2 ||
        values.k1 ||
        values.tolerance?.trim() === '' ||
        !Number.isFinite(tolerance) ||
        tolerance < 0)
    )
      throw new Error('--compare requires two paths and a nonnegative tolerance');
    const comparison = COMPARISONS.find((m) => m === (values.comparison ?? 'strict'));
    if (!comparison || (values.report && values.comparison))
      throw new Error('invalid comparison mode');
    request = { values, positionals, tolerance, comparison };
  } catch (error) {
    io.stderr('memfit bench: ' + (error as Error).message + '\n');
    return EXIT.usage;
  }
  try {
    const { values, positionals, tolerance } = request;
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
    );
    io.stdout(values.json ? JSON.stringify(result) + '\n' : compareMarkdown(result));
    return result.pass ? EXIT.ok : EXIT.failure;
  } catch (error) {
    io.stderr('memfit bench: ' + (error as Error).message + '\n');
    return EXIT.failure;
  }
}
