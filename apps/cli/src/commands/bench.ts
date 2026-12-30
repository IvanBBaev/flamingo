import { readFile, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  BallastSweepError,
  BenchLockBusyError,
  EnforcementRequiredError,
  LeftoverEngineError,
  PreflightTimeoutError,
  WHEN_VALID_MINUTES,
  DEFAULT_CONTEXT,
  PROFILES,
  CACHE_STATES,
  liveCollaborators,
  fitsContext,
  interruptSignal,
  runBench,
  matrixSchema,
  runMatrix,
  selectCells,
  previewMatrix,
  dryRun,
  planRecheck,
  previewRecheck,
  runRecheck,
  formatRecheck,
  formatBusiest,
  formatDryRun,
  formatThresholds,
  loadFails,
  formatRunSummary,
  summarizeRun,
  DEFAULT_WORKLOADS,
  WORKLOAD_NAMES,
  WORKLOADS,
  type BenchCollaborators,
  type BenchFlags,
  type CacheStateName,
  type RecheckOptions,
  type RecheckResult,
} from '@memfit/bench';
import { catalogueEntrySchema } from '@memfit/contracts';
import { listModels } from '@memfit/models';
import { EXIT, type CliIo, type Command, type ExitCode } from '../command.ts';
import { BENCH_REPORT_USAGE, isBenchReport, runBenchReport } from './bench-report.ts';

export const BENCH_DEFAULTS = { ctx: DEFAULT_CONTEXT, reps: 3, out: 'results' } as const;

export function measurementExit(
  statuses: readonly ('error' | 'crashed' | 'valid' | 'resumed' | 'mixed' | 'INVALID')[],
) {
  if (statuses.includes('error') || statuses.includes('crashed')) return EXIT.failure;
  const anyValid = statuses.some((s) => s === 'resumed' || s === 'valid');
  if (statuses.includes('mixed') || (anyValid && statuses.includes('INVALID'))) return EXIT.mixed;
  return anyValid ? EXIT.ok : EXIT.invalid;
}

/**
 * A refusal, not a failed run: another bench holds bench.lock (ADR 0002 §6), an orphaned
 * ballast process (P0-31) or an engine left by a killed bench (P0-60) could not be ended, the cap
 * of `--require-enforced` is not in force, or `--when-valid` reached its limit. A model id that
 * the store does not hold is a wrong argument. Everything else is an execution error.
 */
export function refusalExit(error: unknown): ExitCode {
  return error instanceof BenchUsageError ||
    error instanceof BenchLockBusyError ||
    error instanceof BallastSweepError ||
    error instanceof LeftoverEngineError ||
    error instanceof EnforcementRequiredError ||
    error instanceof PreflightTimeoutError
    ? EXIT.usage
    : EXIT.failure;
}

/**
 * The exit code of `--recheck`: 1 for a regression, 4 when a row needed a new measurement and none
 * is valid, 1 when a cell or its engine failed next to valid ones, and 0 otherwise. A row that was
 * skipped or came out INVALID is reported and does not change the answer of the others.
 */
export function recheckExit(results: readonly RecheckResult[]): ExitCode {
  const has = (...statuses: RecheckResult['status'][]) =>
    results.some((r) => statuses.includes(r.status));
  if (has('regression')) return EXIT.failure;
  if (!has('ok', 'planned'))
    return results.length > 0 && !has('skipped', 'not-measured') ? EXIT.ok : EXIT.invalid;
  return results.some((r) => r.failed) ? EXIT.failure : EXIT.ok;
}

export const BENCH_USAGE = [
  'Usage: memfit bench --recipe <file> --model <file|id> [options]',
  '',
  'Options:',
  '  --recipe <file>    Engine recipe (recipes/<id>.json)',
  '  --model <file|id>  Model file, or the id of a model in the store (see memfit models list)',
  '  --engine-dir <dir> Working directory of the engine, for a recipe that starts a relative path',
  `  --ctx <tokens>     Context size (default ${BENCH_DEFAULTS.ctx}); workloads that do not fit are skipped`,
  `  --reps <n>         Repetitions per workload (default ${BENCH_DEFAULTS.reps})`,
  `  --cache <state>    ${CACHE_STATES.join('|')} (default: per workload)`,
  '  --profile <name>   Fixed repetitions: quick 3, standard 9, scientific 100 (no early stop)',
  '  --enforced <GB>    Memory cap in GB (1 GB = 1024 MiB)',
  '  --require-enforced Exit 2 without starting an engine when the --enforced cap is not in force',
  '  --cap-mib <MiB>    Engine cap, independent of --enforced',
  '  --workload <name>  Select a workload (repeatable)',
  '  --matrix <file>    Run a JSON matrix of cells in order, resuming valid results',
  '  --only <n,...>     Run only these matrix cells, counted from 1',
  '  --from <n>         Run the matrix cells from this one on',
  '  --redo-invalid     Retry invalid matrix cells once at the end',
  '  --retry-crashed    Run the matrix cells in which the bench or the Mac stopped, not skip them',
  '  --recheck <dir>    Measure the rows of <dir> again that another engine build measured, and',
  '                     compare old and new, memory included; new rows go to <dir> or --out',
  '  --parity           Run the parity phase',
  `  --out <dir>        Directory for the records (default ${BENCH_DEFAULTS.out})`,
  '  --dry-run          Preview checks and workload estimates without launching an engine',
  ...BENCH_REPORT_USAGE,
  '  --json             Print a run, dry run, matrix summary, report or comparison as JSON',
  '  --wait             Wait for another running bench instead of exiting 2',
  '  --when-valid [min] Wait until the pre-flight checks pass, then run; exit 2 at the limit',
  `                     (default ${WHEN_VALID_MINUTES} minutes)`,
  '  --quiet            No progress lines on stderr; warnings, errors and results stay',
  '  -h, --help         Show this help',
  '',
  'Measurement exits: 0 all valid or resumed, 1 execution error, 2 usage or refusal,',
  '                   3 mixed valid and invalid, 4 no valid measurements, 130 Ctrl-C.',
  'Invalid records are retained. Failed dry-run preflight exits 2.',
  '',
  'Recheck: takes the newest valid row of each configuration in <dir>. A row whose engine version',
  '  and executable are the installed ones is current and does not run. With --recheck, --model',
  '  (repeatable) adds model files or ids to the store, where models are found by digest; --recipe',
  '  (repeatable) and --engine-dir replace the files that the rows name; --out, --dry-run, --json,',
  '  --wait and --retry-crashed work as above, and nothing else is accepted. A row that cannot be',
  '  measured again is reported and the others still run.',
  '  Exits: 0 no regression, 1 a regression or a failed cell, 2 usage or refusal,',
  '         4 no valid new measurement, 130 Ctrl-C.',
  '',
  'Matrix file example:',
  '  {"out":"results/local","aa":true,"cells":[{"recipe":"recipes/llama-cpp-brew.json","model":"model.gguf"}]}',
  '  Optional canary: {"recipe":"...","reference":"..."} at the top level.',
  '  Canary uses the first cell settings and the reference workload.',
  '  Optional keys at the top level:',
  '    "passes": 2            Valid rows wanted per cell and workload (default 1)',
  '    "order": "shuffled"    file (default; all passes of a cell in a row), interleaved (every',
  '                           cell once per pass) or shuffled (each pass in a seeded order)',
  '    "seed": 7              Seed of the shuffled order; drawn and logged when missing',
  '    "maxCellMinutes": 45   Stop a cell that runs longer and log it as an error',
  '  Optional keys of a cell: "engineDir" is the --engine-dir of its engine; the canary uses the',
  '  one of the first cell. "requireEnforced": true makes the cell INVALID without starting an',
  '  engine when its "enforcedGb" cap is not in force.',
  '  A/A and the canary always run first. Order and errors go to matrix-log.jsonl in "out".',
  '  A cell in which an earlier run crashed is skipped and exits 1; see --retry-crashed.',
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

/** `parseArgs` has no optional values: a bare `--when-valid` gets its default here. */
function withWhenValidDefault(args: readonly string[]): string[] {
  return args.map((arg, index) =>
    arg === '--when-valid' && !/^\d/.test(args[index + 1] ?? '')
      ? `--when-valid=${WHEN_VALID_MINUTES}`
      : arg,
  );
}

/** Parses every `memfit bench` flag up front; throws `BenchUsageError` on any problem. */
export function parseBenchArgs(args: readonly string[]): BenchFlags {
  let values: Record<string, string | string[] | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      args: withWhenValidDefault(args),
      strict: true,
      allowPositionals: false,
      options: {
        'cap-mib': { type: 'string' },
        workload: { type: 'string', multiple: true },
        recipe: { type: 'string' },
        model: { type: 'string' },
        'engine-dir': { type: 'string' },
        ctx: { type: 'string' },
        reps: { type: 'string' },
        profile: { type: 'string' },
        cache: { type: 'string' },
        enforced: { type: 'string' },
        'require-enforced': { type: 'boolean' },
        parity: { type: 'boolean' },
        out: { type: 'string' },
        'dry-run': { type: 'boolean' },
        json: { type: 'boolean' },
        wait: { type: 'boolean' },
        quiet: { type: 'boolean' },
        'when-valid': { type: 'string' },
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
  if (values['when-valid'] !== undefined && values['dry-run'])
    throw new BenchUsageError('choose --when-valid or --dry-run');
  const recipe = text('recipe');
  const model = text('model');
  const engineDir = text('engine-dir');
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
  if (!(workloads ?? DEFAULT_WORKLOADS).some((name) => fitsContext(WORKLOADS[name], ctx))) {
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
  if (values['require-enforced'] && enforcedGb === undefined)
    throw new BenchUsageError('--require-enforced requires --enforced');
  return {
    ...(values['dry-run'] === true ? { dryRun: true } : {}),
    ...(values['json'] === true ? { json: true } : {}),
    recipe,
    model,
    ...(engineDir === undefined ? {} : { engineDir }),
    ctx,
    reps,
    ...(workloads ? { workloads } : {}),
    ...(text('cap-mib') === undefined
      ? {}
      : { capMib: positiveInteger('cap-mib', text('cap-mib'), 0) }),
    ...(cache === undefined ? {} : { cache }),
    ...(enforcedGb === undefined ? {} : { enforcedGb }),
    ...(values['require-enforced'] === true ? { requireEnforced: true } : {}),
    parity: values['parity'] === true,
    out: text('out') ?? BENCH_DEFAULTS.out,
    ...(values['wait'] === true ? { wait: true } : {}),
    ...(values['quiet'] === true ? { quiet: true } : {}),
    ...(values['when-valid'] === undefined
      ? {}
      : {
          whenValidMinutes: positiveInteger('when-valid', text('when-valid'), WHEN_VALID_MINUTES),
        }),
  };
}

function isModelId(text: string): boolean {
  return catalogueEntrySchema.shape.id.safeParse(text).success;
}

async function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (found) => found.isFile(),
    () => false,
  );
}

async function requireEngineDir(dir: string | undefined): Promise<void> {
  const found = dir === undefined ? undefined : await stat(dir).catch(() => null);
  if (found === null || found?.isDirectory() === false)
    throw new BenchUsageError(`--engine-dir is not a directory: ${dir}`);
}

/** The first part of a split model is the one an engine opens. */
const FIRST_PART = /-0*1-of-\d+\.gguf$/;
const ANY_PART = /-\d+-of-\d+\.gguf$/;

/**
 * The file behind `--model`: a path as it is, a model id through the store in `modelsDir`. A
 * file with the name of an id wins. A name that ends in `.gguf` and is not in the store stays
 * a path. Throws `BenchUsageError` for an id without one usable file.
 */
export async function resolveModel(model: string, modelsDir: string): Promise<string> {
  if (!isModelId(model) || (await isFile(model))) return model;
  const files = (await listModels(modelsDir)).filter((stored) => stored.id === model);
  if (files.length === 0) {
    if (model.endsWith('.gguf')) return model;
    throw new BenchUsageError(`no file and no model in the store is called '${model}'`);
  }
  const split = files.every((stored) => ANY_PART.test(stored.file));
  const heads = split ? files.filter((stored) => FIRST_PART.test(stored.file)) : files;
  const [found] = heads;
  if (found === undefined || heads.length > 1)
    throw new BenchUsageError(
      `model '${model}' has ${files.length} files in the store, pass the path of one: ` +
        files.map((stored) => stored.file).join(', '),
    );
  if (found.broken)
    throw new BenchUsageError(
      `the file of model '${model}' is gone: ${found.target ?? found.path}`,
    );
  // Of an imported model the store holds a link; the engine and the tools get the file itself.
  return realpath(found.path);
}

/**
 * Finds the model of a row by its digest: first in `given` (files or ids), then in the store. Only
 * files of the right size are hashed, each once.
 */
async function modelFinder(
  given: readonly string[],
  modelsDir: string,
  describeModel: BenchCollaborators['describeModel'],
): Promise<RecheckOptions['findModel']> {
  const files: { path: string; bytes?: number }[] = [];
  for (const model of given) {
    const path = await resolveModel(model, modelsDir);
    const found = await stat(path).catch(() => null);
    if (!found) throw new BenchUsageError(`--model does not exist: ${path}`);
    // The size of a directory is known only after its files were read.
    files.push({ path, ...(found.isFile() ? { bytes: found.size } : {}) });
  }
  for (const stored of await listModels(modelsDir))
    if (!stored.broken) files.push({ path: await realpath(stored.path), bytes: stored.bytes });
  const digests = new Map<string, string>();
  return async (wanted) => {
    for (const { path, bytes } of files) {
      if (bytes !== undefined && bytes !== wanted.sizeBytes) continue;
      const digest = digests.get(path) ?? (await describeModel(path)).sha256;
      digests.set(path, digest);
      if (digest === wanted.sha256) return path;
    }
    return null;
  };
}

/** `memfit bench --recheck <dir>`: do the rows of `<dir>` hold with the installed engines? */
async function runBenchRecheck(
  args: readonly string[],
  io: CliIo,
  collaborators: () => BenchCollaborators,
  interrupts: typeof interruptSignal,
): Promise<ExitCode> {
  const tell = (message: string) => io.stderr(`memfit bench: ${message}\n`);
  let values;
  try {
    ({ values } = parseArgs({
      args: [...args],
      allowPositionals: false,
      strict: true,
      options: {
        recheck: { type: 'string' },
        model: { type: 'string', multiple: true },
        recipe: { type: 'string', multiple: true },
        'engine-dir': { type: 'string' },
        out: { type: 'string' },
        'dry-run': { type: 'boolean' },
        json: { type: 'boolean' },
        wait: { type: 'boolean' },
        'retry-crashed': { type: 'boolean' },
      },
    }));
  } catch (error) {
    tell((error as Error).message);
    return EXIT.usage;
  }
  const dir = values.recheck;
  const print = (results: readonly RecheckResult[]) =>
    io.stdout(
      values.json ? JSON.stringify({ rows: results }, null, 2) + '\n' : formatRecheck(results),
    );
  let interruptedBy: NodeJS.Signals | undefined;
  let interrupt: ReturnType<typeof interruptSignal> | undefined;
  try {
    const found = dir ? await stat(dir).catch(() => null) : null;
    if (!dir || !found?.isDirectory())
      throw new BenchUsageError(`--recheck is not a directory: ${dir}`);
    if (values.out === '') throw new BenchUsageError('--out requires a directory');
    await requireEngineDir(values['engine-dir']);
    const c = { ...collaborators(), warn: tell };
    const modelsDir = join(c.home, '.memfit', 'models');
    const plan = await planRecheck(
      {
        dir,
        ...(values.out === undefined ? {} : { out: values.out }),
        ...(values['engine-dir'] === undefined ? {} : { engineDir: values['engine-dir'] }),
        recipes: values.recipe ?? [],
        findModel: await modelFinder(values.model ?? [], modelsDir, c.describeModel),
      },
      c,
    );
    if (values['dry-run']) {
      const preview = previewRecheck(plan);
      print(preview);
      return recheckExit(preview);
    }
    // Only from here on is there an engine to end in order; planning stops at once.
    interrupt = interrupts();
    interrupt.onInterrupt((name) => (interruptedBy ??= name));
    const results = await runRecheck(plan, c, {
      signal: interrupt.signal,
      wait: values.wait ?? false,
      retryCrashed: values['retry-crashed'] ?? false,
    });
    print(results);
    return interruptedBy === undefined ? recheckExit(results) : interrupted(io, interruptedBy);
  } catch (error) {
    if (interruptedBy !== undefined) return interrupted(io, interruptedBy);
    tell((error as Error).message);
    return refusalExit(error);
  } finally {
    interrupt?.dispose();
  }
}

/** Says why the run stopped; the status is the one of a program that a signal ended (SIGINT 130). */
function interrupted(io: CliIo, name: NodeJS.Signals): ExitCode {
  io.stderr(`memfit bench: interrupted by ${name}\n`);
  // Outside memfit's own exit codes, like the status of a command under `memfit hold`.
  return (128 + constants.signals[name]) as ExitCode;
}

/**
 * `memfit bench` with replaceable collaborators (tests inject the host probe and sampler) and
 * interrupt source.
 */
export function createBenchCommand(
  collaborators: () => BenchCollaborators = liveCollaborators,
  interrupts: typeof interruptSignal = interruptSignal,
): Command {
  return {
    name: 'bench',
    summary: 'Measure an engine and model under a memory cap',
    async run(args, io) {
      if (args.includes('--help') || args.includes('-h')) {
        io.stdout(BENCH_USAGE);
        return EXIT.ok;
      }
      if (isBenchReport(args)) return runBenchReport(args, io);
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
              'retry-crashed': { type: 'boolean' },
              only: { type: 'string' },
              from: { type: 'string' },
              json: { type: 'boolean' },
            },
          });
          if (!values.matrix) throw new BenchUsageError('--matrix requires a file');
          const selection = {
            ...(values.only === undefined
              ? {}
              : { only: values.only.split(',').map((n) => positiveInteger('only', n.trim(), 0)) }),
            ...(values.from === undefined ? {} : { from: positiveInteger('from', values.from, 0) }),
          };
          const matrix = matrixSchema.parse(JSON.parse(await readFile(values.matrix, 'utf8')));
          selectCells(matrix.cells.length, selection);
          options = { matrix, values, selection };
        } catch (error) {
          io.stderr('memfit bench: ' + (error as Error).message + '\n');
          return EXIT.usage;
        }
        try {
          const { matrix, values, selection } = options;
          const c = {
            ...collaborators(),
            warn: (message: string) => io.stderr('memfit bench: ' + message + '\n'),
          };
          if (values['dry-run']) {
            const plan = await previewMatrix(matrix, c, selection);
            if (values.json) io.stdout(JSON.stringify(plan) + '\n');
            else {
              if (plan.canary) io.stdout('Canary\n' + formatDryRun(plan.canary));
              plan.plans.forEach((cell, i) =>
                io.stdout(
                  'Cell ' +
                    ((plan.cells[i] ?? i) + 1) +
                    (plan.aa && i === 0 ? ' (A/A ×2)' : '') +
                    '\n' +
                    formatDryRun(cell),
                ),
              );
              io.stdout(
                (plan.passes > 1 ? `Passes: ${plan.passes}, order ${plan.order}\n` : '') +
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
            retryCrashed: values['retry-crashed'] ?? false,
            ...selection,
          });
          if (values.json) io.stdout(JSON.stringify({ cells: summaries }) + '\n');
          else
            for (const row of summaries)
              io.stdout(
                `Cell ${row.index + 1}${matrix.passes > 1 ? ` pass ${row.pass}` : ''}: ` +
                  `${row.status} (${row.attempts} attempts)  ${(row.elapsedMs / 1000).toFixed(1)} s\n`,
              );
          return measurementExit(summaries.map((row) => row.status));
        } catch (error) {
          io.stderr('memfit bench: ' + (error as Error).message + '\n');
          return refusalExit(error);
        }
      }
      if (args.some((arg) => arg === '--recheck' || arg.startsWith('--recheck=')))
        return runBenchRecheck(args, io, collaborators, interrupts);
      let flags: BenchFlags;
      try {
        flags = parseBenchArgs(args);
      } catch (error) {
        if (!(error instanceof BenchUsageError)) throw error;
        io.stderr(`memfit bench: ${error.message}\n\n${BENCH_USAGE}`);
        return EXIT.usage;
      }
      let c: BenchCollaborators;
      try {
        c = collaborators();
        const modelsDir = join(c.home, '.memfit', 'models');
        flags = { ...flags, model: await resolveModel(flags.model, modelsDir) };
        await requireEngineDir(flags.engineDir);
        if (flags.dryRun) {
          const plan = await dryRun(flags, c);
          io.stdout(formatDryRun(plan, flags.json === true));
          if (flags.json !== true) {
            io.stdout(formatThresholds());
            // Process names are for the reader only, so they stay out of a redirected preview.
            if (c.busiest !== undefined && loadFails(plan.reasons))
              io.stderr(formatBusiest(await c.busiest()));
          }
          return plan.status === 'valid' ? EXIT.ok : EXIT.usage;
        }
      } catch (error) {
        io.stderr(`memfit bench: ${(error as Error).message}\n`);
        return refusalExit(error);
      }
      const interrupt = interrupts();
      let interruptedBy: NodeJS.Signals | undefined;
      interrupt.onInterrupt((name) => (interruptedBy ??= name));
      const tell = (message: string) => io.stderr(`memfit bench: ${message}\n`);
      try {
        const run = await runBench(
          { flags, command: ['memfit', 'bench', ...args], signal: interrupt.signal },
          { ...c, warn: tell, ...(flags.quiet === true ? {} : { progress: tell }) },
        );
        for (const name of run.skipped) {
          io.stderr(`memfit bench: skipped ${name}, it does not fit --ctx ${flags.ctx}\n`);
        }
        const summary = summarizeRun(run);
        io.stdout(
          flags.json === true ? JSON.stringify(summary, null, 2) + '\n' : formatRunSummary(summary),
        );
        for (const { document } of run.failures) {
          if (document.stderrTail !== undefined) {
            io.stderr(`memfit bench: last engine output:\n${document.stderrTail}\n`);
          }
        }
        if (interruptedBy !== undefined) return interrupted(io, interruptedBy);
        return measurementExit([
          ...run.records.map((r) => r.validity.status),
          ...run.failures.map(() => 'INVALID' as const),
        ]);
      } catch (error) {
        if (interruptedBy !== undefined) return interrupted(io, interruptedBy);
        io.stderr(`memfit bench: ${(error as Error).message}\n`);
        return refusalExit(error);
      } finally {
        interrupt.dispose();
      }
    },
  };
}

export const benchCommand = createBenchCommand();
