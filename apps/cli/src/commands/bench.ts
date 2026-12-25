import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  BallastSweepError,
  BenchLockBusyError,
  DEFAULT_CONTEXT,
  PROFILES,
  COMPARISONS,
  reportInputs,
  makeReport,
  reportMarkdown,
  compareRecords,
  compareMarkdown,
  CACHE_STATES,
  defaultCollaborators,
  fitsContext,
  runBench,
  matrixSchema,
  runMatrix,
  previewMatrix,
  dryRun,
  formatDryRun,
  WORKLOAD_NAMES,
  WORKLOADS,
  type BenchCollaborators,
  type BenchFlags,
  type CacheStateName,
} from '@memfit/bench';
import { EXIT, type Command, type ExitCode } from '../command.ts';

export const BENCH_DEFAULTS = { ctx: DEFAULT_CONTEXT, reps: 3, out: 'results' } as const;

export function measurementExit(
  statuses: readonly ('error' | 'valid' | 'resumed' | 'mixed' | 'INVALID')[],
) {
  if (statuses.includes('error')) return EXIT.failure;
  const anyValid = statuses.some((s) => s === 'resumed' || s === 'valid');
  if (statuses.includes('mixed') || (anyValid && statuses.includes('INVALID'))) return EXIT.mixed;
  return anyValid ? EXIT.ok : EXIT.invalid;
}

/**
 * A refusal, not a failed run: another bench holds bench.lock (ADR 0002 §6), or an orphaned
 * ballast process could not be ended (P0-31). Everything else is an execution error.
 */
export function refusalExit(error: unknown): ExitCode {
  return error instanceof BenchLockBusyError || error instanceof BallastSweepError
    ? EXIT.usage
    : EXIT.failure;
}

export const BENCH_USAGE = [
  'Usage: memfit bench --recipe <file> --model <file> [options]',
  '',
  'Options:',
  '  --recipe <file>    Engine recipe (recipes/<id>.json)',
  '  --model <file>     Model file',
  `  --ctx <tokens>     Context size (default ${BENCH_DEFAULTS.ctx}); workloads that do not fit are skipped`,
  `  --reps <n>         Repetitions per workload (default ${BENCH_DEFAULTS.reps})`,
  `  --cache <state>    ${CACHE_STATES.join('|')} (default: per workload)`,
  '  --profile <name>   Fixed repetitions: quick 3, standard 9, scientific 100 (no early stop)',
  '  --enforced <GB>    Memory cap in GB (1 GB = 1024 MiB)',
  '  --cap-mib <MiB>    Engine cap, independent of --enforced',
  '  --workload <name>  Select a workload (repeatable)',
  '  --matrix <file>    Run a JSON matrix of cells in order, resuming valid results',
  '  --redo-invalid     Retry invalid matrix cells once at the end',
  '  --parity           Run the parity phase',
  `  --out <dir>        Directory for the records (default ${BENCH_DEFAULTS.out})`,
  '  --dry-run          Preview checks and workload estimates without launching an engine',
  '  --report <paths...>  Verify records and print a Markdown report',
  '  --k1               Include K1 performance thresholds in the report',
  '  --compare <a> <b>  Compare records or directories',
  '  --comparison <mode>  strict (default), cross-build, cross-machine or cross-budget',
  '  --tolerance <pct>  Maximum absolute delta for comparisons (default 10)',
  '  --json             Print a dry run, report or comparison as JSON',
  '  --wait             Wait for another running bench instead of exiting 2',
  '  -h, --help         Show this help',
  '',
  'Measurement exits: 0 all valid or resumed, 1 execution error, 2 usage or refusal,',
  '                   3 mixed valid and invalid, 4 no valid measurements.',
  'Invalid records are retained. Failed dry-run preflight exits 2.',
  '',
  'Matrix file example:',
  '  {"out":"results/local","aa":true,"cells":[{"recipe":"recipes/llama-cpp-brew.json","model":"model.gguf"}]}',
  '  Optional canary: {"recipe":"...","reference":"..."} at the top level.',
  '  Canary uses the first cell settings and the reference workload.',
  '',
].join('\n');

/** A wrong or missing flag; the command prints it with the usage and exits 2. */
export class BenchUsageError extends Error {
  override readonly name = 'BenchUsageError';
}

function positiveInteger(flag: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1) {
    throw new BenchUsageError(`--${flag} must be a positive integer, got '${raw}'`);
  }
  return value;
}

/** Parses the GB value of `--enforced`; throws `BenchUsageError` unless it is positive. */
export function parseEnforcedGb(raw: string): number {
  const value = Number(raw);
  if (!/^\d+(?:\.\d+)?$/.test(raw) || !(value > 0)) {
    throw new BenchUsageError(`--enforced must be a positive number of GB, got '${raw}'`);
  }
  return value;
}

function isCacheState(value: string): value is CacheStateName {
  return (CACHE_STATES as readonly string[]).includes(value);
}

/** Parses every `memfit bench` flag up front; throws `BenchUsageError` on any problem. */
export function parseBenchArgs(args: readonly string[]): BenchFlags {
  let values: Record<string, string | string[] | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: false,
      options: {
        'cap-mib': { type: 'string' },
        workload: { type: 'string', multiple: true },
        recipe: { type: 'string' },
        model: { type: 'string' },
        ctx: { type: 'string' },
        reps: { type: 'string' },
        profile: { type: 'string' },
        cache: { type: 'string' },
        enforced: { type: 'string' },
        parity: { type: 'boolean' },
        out: { type: 'string' },
        'dry-run': { type: 'boolean' },
        json: { type: 'boolean' },
        wait: { type: 'boolean' },
      },
    }));
  } catch (error) {
    throw new BenchUsageError((error as Error).message);
  }
  const text = (name: string): string | undefined => {
    const value = values[name];
    if (value === '') throw new BenchUsageError(`--${name} must not be empty`);
    return typeof value === 'string' ? value : undefined;
  };
  if (values['json'] && !values['dry-run']) throw new BenchUsageError('--json requires --dry-run');
  const recipe = text('recipe');
  const model = text('model');
  if (recipe === undefined) throw new BenchUsageError('--recipe is required');
  if (model === undefined) throw new BenchUsageError('--model is required');

  const ctx = positiveInteger('ctx', text('ctx'), BENCH_DEFAULTS.ctx);
  const raw = values['workload'];
  const workloads = Array.isArray(raw)
    ? raw.map((value) => {
        const name = WORKLOAD_NAMES.find((n) => n === value);
        if (!name) throw new BenchUsageError('unknown workload: ' + value);
        return name;
      })
    : undefined;
  if (workloads && workloads.length !== new Set(workloads).size)
    throw new BenchUsageError('duplicate workload');
  if (!(workloads ?? WORKLOAD_NAMES).some((name) => fitsContext(WORKLOADS[name], ctx))) {
    throw new BenchUsageError(`--ctx ${ctx} is too small for every workload`);
  }
  const profile = text('profile');
  if (profile !== undefined && (!Object.hasOwn(PROFILES, profile) || text('reps') !== undefined))
    throw new BenchUsageError('choose --reps or --profile quick|standard|scientific');
  const reps =
    profile === undefined
      ? positiveInteger('reps', text('reps'), BENCH_DEFAULTS.reps)
      : PROFILES[profile as keyof typeof PROFILES];

  const cache = text('cache');
  if (cache !== undefined && !isCacheState(cache)) {
    throw new BenchUsageError(`--cache must be one of ${CACHE_STATES.join(', ')}, got '${cache}'`);
  }
  const enforcedRaw = text('enforced');
  const enforcedGb = enforcedRaw === undefined ? undefined : parseEnforcedGb(enforcedRaw);
  return {
    ...(values['dry-run'] ? { dryRun: true, json: values['json'] === true } : {}),
    recipe,
    model,
    ctx,
    reps,
    ...(workloads ? { workloads } : {}),
    ...(text('cap-mib') === undefined
      ? {}
      : { capMib: positiveInteger('cap-mib', text('cap-mib'), 0) }),
    ...(cache === undefined ? {} : { cache }),
    ...(enforcedGb === undefined ? {} : { enforcedGb }),
    parity: values['parity'] === true,
    out: text('out') ?? BENCH_DEFAULTS.out,
    ...(values['wait'] === true ? { wait: true } : {}),
  };
}

/** `memfit bench` with replaceable collaborators (tests inject the host probe and sampler). */
export function createBenchCommand(
  collaborators: () => BenchCollaborators = defaultCollaborators,
): Command {
  return {
    name: 'bench',
    summary: 'Measure an engine and model under a memory cap',
    async run(args, io) {
      if (args.includes('--help') || args.includes('-h')) {
        io.stdout(BENCH_USAGE);
        return EXIT.ok;
      }
      if (args.includes('--report') || args.includes('--compare')) {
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
          if (values.report && values.compare) throw new BenchUsageError('choose one report mode');
          if (values.report && (!positionals.length || values.tolerance !== undefined))
            throw new BenchUsageError(
              '--report requires input paths and does not take --tolerance',
            );
          const tolerance = Number(values.tolerance ?? 10);
          if (
            values.compare &&
            (positionals.length !== 2 ||
              values.k1 ||
              values.tolerance?.trim() === '' ||
              !Number.isFinite(tolerance) ||
              tolerance < 0)
          )
            throw new BenchUsageError('--compare requires two paths and a nonnegative tolerance');
          const comparison = COMPARISONS.find((m) => m === (values.comparison ?? 'strict'));
          if (!comparison || (values.report && values.comparison))
            throw new BenchUsageError('invalid comparison mode');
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
      if (args.some((arg) => arg === '--matrix' || arg.startsWith('--matrix='))) {
        let options;
        try {
          const { values } = parseArgs({
            args: [...args],
            allowPositionals: false,
            strict: true,
            options: {
              matrix: { type: 'string' },
              wait: { type: 'boolean' },
              'dry-run': { type: 'boolean' },
              'redo-invalid': { type: 'boolean' },
              json: { type: 'boolean' },
            },
          });
          if (!values.matrix) throw new BenchUsageError('--matrix requires a file');
          if (values.json && !values['dry-run'])
            throw new BenchUsageError('--json requires --dry-run');
          const matrix = matrixSchema.parse(JSON.parse(await readFile(values.matrix, 'utf8')));
          options = { matrix, values };
        } catch (error) {
          io.stderr('memfit bench: ' + (error as Error).message + '\n');
          return EXIT.usage;
        }
        try {
          const { matrix, values } = options;
          const c = {
            ...collaborators(),
            warn: (message: string) => io.stderr('memfit bench: ' + message + '\n'),
          };
          if (values['dry-run']) {
            const plan = await previewMatrix(matrix, c);
            if (values.json) io.stdout(JSON.stringify(plan) + '\n');
            else {
              if (plan.canary) io.stdout('Canary\n' + formatDryRun(plan.canary));
              plan.plans.forEach((cell, i) =>
                io.stdout(
                  'Cell ' +
                    (i + 1) +
                    (plan.aa && i === 0 ? ' (A/A ×2)' : '') +
                    '\n' +
                    formatDryRun(cell),
                ),
              );
              io.stdout(
                'Total estimate: ' +
                  (plan.totalMs === null ? 'unknown' : plan.totalMs + ' ms') +
                  '\n',
              );
            }
            return plan.valid ? EXIT.ok : EXIT.usage;
          }
          const summaries = await runMatrix(matrix, c, {
            wait: values.wait ?? false,
            redoInvalid: values['redo-invalid'] ?? false,
          });
          for (const row of summaries)
            io.stdout(
              'Cell ' + (row.index + 1) + ': ' + row.status + ' (' + row.attempts + ' attempts)\n',
            );
          return measurementExit(summaries.map((row) => row.status));
        } catch (error) {
          io.stderr('memfit bench: ' + (error as Error).message + '\n');
          return refusalExit(error);
        }
      }
      let flags: BenchFlags;
      try {
        flags = parseBenchArgs(args);
      } catch (error) {
        if (!(error instanceof BenchUsageError)) throw error;
        io.stderr(`memfit bench: ${error.message}\n\n${BENCH_USAGE}`);
        return EXIT.usage;
      }
      try {
        if (flags.dryRun) {
          const plan = await dryRun(flags, collaborators());
          io.stdout(formatDryRun(plan, flags.json === true));
          return plan.status === 'valid' ? EXIT.ok : EXIT.usage;
        }
        const run = await runBench(
          { flags, command: ['memfit', 'bench', ...args] },
          { ...collaborators(), warn: (message) => io.stderr(`memfit bench: ${message}\n`) },
        );
        for (const name of run.skipped) {
          io.stderr(`memfit bench: skipped ${name}, it does not fit --ctx ${flags.ctx}\n`);
        }
        run.records.forEach((record, index) => {
          const { median, spreadPct, unit } = record.results;
          const status = String(record.validity['status'] ?? 'unknown');
          io.stdout(
            `${record.workload.name}  median ${median} ${unit}  spread ${spreadPct} %  ` +
              `${status}  ${run.paths[index] ?? ''}\n`,
          );
        });
        return measurementExit(run.records.map((r) => r.validity.status));
      } catch (error) {
        io.stderr(`memfit bench: ${(error as Error).message}\n`);
        return refusalExit(error);
      }
    },
  };
}

export const benchCommand = createBenchCommand();
