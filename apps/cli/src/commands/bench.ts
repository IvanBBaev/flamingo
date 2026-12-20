import { parseArgs } from 'node:util';
import {
  BenchLockBusyError,
  CACHE_STATES,
  defaultCollaborators,
  fitsContext,
  runBench,
  dryRun,
  formatDryRun,
  WORKLOAD_NAMES,
  WORKLOADS,
  type BenchCollaborators,
  type BenchFlags,
  type CacheStateName,
} from '@memfit/bench';
import { EXIT, type Command } from '../command.ts';

export const BENCH_DEFAULTS = { ctx: 32768, reps: 3, out: 'results' } as const;

export const BENCH_USAGE = [
  'Usage: memfit bench --recipe <file> --model <file> [options]',
  '',
  'Options:',
  '  --recipe <file>    Engine recipe (recipes/<id>.json)',
  '  --model <file>     Model file',
  `  --ctx <tokens>     Context size (default ${BENCH_DEFAULTS.ctx}); workloads that do not fit are skipped`,
  `  --reps <n>         Repetitions per workload (default ${BENCH_DEFAULTS.reps})`,
  `  --cache <state>    ${CACHE_STATES.join('|')} (default: per workload)`,
  '  --enforced <GB>    Memory cap in GB (1 GB = 1024 MiB)',
  '  --parity           Run the parity phase',
  `  --out <dir>        Directory for the records (default ${BENCH_DEFAULTS.out})`,
  '  --dry-run          Preview checks and workload estimates without launching an engine',
  '  --json             Print the dry run as JSON',
  '  --wait             Wait for another running bench instead of exiting 2',
  '  -h, --help         Show this help',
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

function isCacheState(value: string): value is CacheStateName {
  return (CACHE_STATES as readonly string[]).includes(value);
}

/** Parses every `memfit bench` flag up front; throws `BenchUsageError` on any problem. */
export function parseBenchArgs(args: readonly string[]): BenchFlags {
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: false,
      options: {
        recipe: { type: 'string' },
        model: { type: 'string' },
        ctx: { type: 'string' },
        reps: { type: 'string' },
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
  if (!WORKLOAD_NAMES.some((name) => fitsContext(WORKLOADS[name], ctx))) {
    throw new BenchUsageError(`--ctx ${ctx} is too small for every workload`);
  }
  const reps = positiveInteger('reps', text('reps'), BENCH_DEFAULTS.reps);

  const cache = text('cache');
  if (cache !== undefined && !isCacheState(cache)) {
    throw new BenchUsageError(`--cache must be one of ${CACHE_STATES.join(', ')}, got '${cache}'`);
  }
  const enforcedRaw = text('enforced');
  let enforcedGb: number | undefined;
  if (enforcedRaw !== undefined) {
    enforcedGb = Number(enforcedRaw);
    if (!/^\d+(?:\.\d+)?$/.test(enforcedRaw) || !(enforcedGb > 0)) {
      throw new BenchUsageError(`--enforced must be a positive number of GB, got '${enforcedRaw}'`);
    }
  }
  return {
    ...(values['dry-run'] ? { dryRun: true, json: values['json'] === true } : {}),
    recipe,
    model,
    ctx,
    reps,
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
        return EXIT.ok;
      } catch (error) {
        io.stderr(`memfit bench: ${(error as Error).message}\n`);
        // Another bench holds bench.lock (ADR 0002 §6): a usage conflict, not a failed run.
        return error instanceof BenchLockBusyError ? EXIT.usage : EXIT.failure;
      }
    },
  };
}

export const benchCommand = createBenchCommand();
