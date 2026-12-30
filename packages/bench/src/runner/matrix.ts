import { configuration } from './identity.ts';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import {
  benchRecordSchema,
  canonicalSha256,
  verifySeal,
  BENCH_RECORD_ID_OMIT,
  type BenchRecord,
} from '@memfit/contracts';
import { acquireBenchLock } from '../lock/index.ts';
import { ballastRunDir } from '../phases/cache/sweep.ts';
import {
  aaCalibration,
  calibrationReasons,
  calibratedValidityPhase,
  canaryCheck,
  withReasons,
  withCalibration,
  type Calibration,
} from '../phases/validity/index.ts';
import { buildRecord, readFailures, redactHome, type StoredFailure } from '../record/index.ts';
import { DEFAULT_WORKLOADS, WORKLOAD_NAMES, WORKLOADS, fitsContext } from '../workloads/index.ts';
import { dryRun, readRecords, type DryRunPlan } from './dry-run.ts';
import {
  EnforcementRequiredError,
  runLocked,
  type BenchCollaborators,
  type SizeCache,
} from './index.ts';
import { preventSleep, type KeepAwake } from './awake.ts';
import type { MemoryBaseline } from './evidence.ts';
import { openMatrixJournal, type JournalEntry } from './journal.ts';
import {
  drawSeed,
  MATRIX_ORDERS,
  matrixSteps,
  MAX_SEED,
  selectCells,
  type CellSelection,
  type MatrixStep,
} from './order.ts';
import { CACHE_STATES, engineOptions, type BenchFlags } from './types.ts';

export { matrixJournalPath, type JournalEntry } from './journal.ts';
export {
  CellSelectionError,
  MATRIX_ORDERS,
  matrixSteps,
  selectCells,
  type CellSelection,
  type MatrixOrder,
  type MatrixStep,
} from './order.ts';
export * from './recheck.ts';

const path = z.string().trim().min(1);
const cellSchema = z
  .strictObject({
    recipe: path,
    model: path,
    /** Working directory of the version probe and the engine. */
    engineDir: path.optional(),
    ctx: z.int().positive().default(32768),
    reps: z.int().positive().default(3),
    cache: z.enum(CACHE_STATES).optional(),
    enforcedGb: z.number().positive().optional(),
    capMib: z.int().positive().optional(),
    /** Starts no engine, and makes the cell INVALID, unless the `enforcedGb` cap is in force. */
    requireEnforced: z.boolean().optional(),
    workloads: z
      .array(z.enum(WORKLOAD_NAMES))
      .min(1)
      .refine((a) => new Set(a).size === a.length, 'duplicate workload')
      .optional(),
    parity: z.boolean().default(false),
  })
  .refine(
    (cell) =>
      (cell.workloads ?? DEFAULT_WORKLOADS).some((name) => fitsContext(WORKLOADS[name], cell.ctx)),
    'no workload fits the context',
  )
  .refine(
    (cell) => !cell.requireEnforced || cell.enforcedGb !== undefined,
    'requireEnforced needs enforcedGb',
  );
export const matrixSchema = z.strictObject({
  out: path,
  cells: z.array(cellSchema).nonempty(),
  aa: z.boolean().default(false),
  canary: z.strictObject({ recipe: path, reference: path }).optional(),
  /** Valid rows wanted per cell and workload. */
  passes: z.int().positive().default(1),
  order: z.enum(MATRIX_ORDERS).default('file'),
  /** Of the `shuffled` order; drawn when missing. */
  seed: z.int().min(0).max(MAX_SEED).optional(),
  /** Wall time of one measurement of a cell, its settle wait included. At most a week. */
  maxCellMinutes: z.number().positive().max(10_080).optional(),
});
export type Matrix = z.infer<typeof matrixSchema>;
type Cell = Matrix['cells'][number];
/** The result of one cell in one pass. */
export type CellSummary = {
  /** Counted from 0. */
  index: number;
  /** Counted from 1. The A/A measurements of a cell are summarized as pass 1. */
  pass: number;
  /** `crashed`: an earlier run stopped in this cell, so it was skipped. */
  status: 'valid' | 'mixed' | 'INVALID' | 'resumed' | 'error' | 'crashed';
  attempts: number;
  /** Time of all attempts on the monotonic clock. */
  elapsedMs: number;
  error?: string;
};

function flagsOf(cell: Cell, out: string): BenchFlags {
  const { recipe, model, ctx, reps, cache, enforcedGb, capMib, workloads, parity } = cell;
  return {
    recipe,
    model,
    ctx,
    reps,
    parity,
    out,
    ...(cell.engineDir ? { engineDir: cell.engineDir } : {}),
    ...(cache ? { cache } : {}),
    ...(enforcedGb ? { enforcedGb } : {}),
    ...(capMib ? { capMib } : {}),
    ...(cell.requireEnforced ? { requireEnforced: true } : {}),
    ...(workloads ? { workloads } : {}),
  };
}

export function cellCommand(flags: BenchFlags): string[] {
  const argv = [
    'memfit',
    'bench',
    '--recipe',
    flags.recipe,
    '--model',
    flags.model,
    '--ctx',
    String(flags.ctx),
    '--reps',
    String(flags.reps),
    '--out',
    flags.out,
  ];
  if (flags.engineDir) argv.push('--engine-dir', flags.engineDir);
  if (flags.cache) argv.push('--cache', flags.cache);
  if (flags.enforcedGb) argv.push('--enforced', String(flags.enforcedGb));
  if (flags.requireEnforced) argv.push('--require-enforced');
  if (flags.capMib) argv.push('--cap-mib', String(flags.capMib));
  if (flags.parity) argv.push('--parity');
  for (const name of flags.workloads ?? []) argv.push('--workload', name);
  return argv;
}

async function canaryCell(matrix: Matrix) {
  if (!matrix.canary) return;
  const reference = benchRecordSchema.parse(
    JSON.parse(await readFile(matrix.canary.reference, 'utf8')),
  );
  const seal = verifySeal(reference, { omit: BENCH_RECORD_ID_OMIT });
  if (!seal.hashOk || !seal.idOk || reference.validity.status !== 'valid')
    throw new Error('Canary requires a valid sealed reference');
  const first = matrix.cells[0]!;
  const cell = cellSchema.parse({
    ...first,
    recipe: matrix.canary.recipe,
    workloads: [reference.workload.name],
  });
  return { cell, reference };
}

/** What a run of the selected cells would do, without the rows that a resumed run skips. */
export async function previewMatrix(
  matrix: Matrix,
  c: BenchCollaborators,
  selection: CellSelection = {},
) {
  const cells = selectCells(matrix.cells.length, selection);
  const canary = await canaryCell(matrix);
  const plans: DryRunPlan[] = [];
  for (const index of cells) plans.push(await dryRun(flagsOf(matrix.cells[index]!, matrix.out), c));
  const check = canary ? await dryRun(flagsOf(canary.cell, matrix.out), c) : undefined;
  // The two A/A measurements of the first cell stand for its first two passes.
  const scheduled = [
    ...(check ? [check] : []),
    ...plans.flatMap((plan, i) =>
      Array<DryRunPlan>(matrix.aa && i === 0 ? Math.max(2, matrix.passes) : matrix.passes).fill(
        plan,
      ),
    ),
  ];
  // Each plan's sizing pass counts once; cells that reuse sizes make this an upper bound.
  const times = scheduled.flatMap((p) => [
    p.sizing.estimateMs,
    ...p.workloads.filter((w) => !w.skip).map((w) => w.estimateMs),
  ]);
  const totalMs = times.includes(null) ? null : times.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  return {
    /** The cell index of each plan, counted from 0. */
    cells,
    plans,
    canary: check,
    aa: matrix.aa,
    passes: matrix.passes,
    order: matrix.order,
    totalMs,
    valid: scheduled.every((p) => p.status === 'valid'),
  };
}

/** Calls `onEnd` after `ms`; the result cancels it. */
export type StartTimer = (ms: number, onEnd: () => void) => () => void;
const startTimeout: StartTimer = (ms, onEnd) => {
  const timer = setTimeout(onEnd, ms);
  return () => clearTimeout(timer);
};

type Measured = {
  /** The rows of this measurement, and one earlier row per workload that was complete. */
  readonly records: readonly BenchRecord[];
  readonly failures: readonly StoredFailure[];
  /** Engine deaths known before; these workloads were not measured. */
  readonly known: readonly StoredFailure[];
  /** Everything comes from an earlier run; nothing was measured. */
  readonly earlier?: boolean;
};
type Held = { record: BenchRecord; onSealed?: (id: string) => Promise<void> };
type Options = CellSelection & {
  wait?: boolean;
  redoInvalid?: boolean;
  /** Runs the cells an earlier run stopped in, instead of skipping them. */
  retryCrashed?: boolean;
  /** Measures every selected cell, also one with stored valid rows or a known engine death. */
  fresh?: boolean;
  signal?: AbortSignal;
  keepAwake?: KeepAwake;
  /** The timer behind `maxCellMinutes`. */
  startTimer?: StartTimer;
};

export async function runMatrix(
  matrix: Matrix,
  c: BenchCollaborators,
  options: Options = {},
): Promise<CellSummary[]> {
  const cells = selectCells(matrix.cells.length, options);
  const abort = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, abort.signal]) : abort.signal;
  const interrupt = () => abort.abort(new Error('matrix interrupted'));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    const lock = await acquireBenchLock({
      path: c.lockPath,
      signal,
      wait: options.wait ?? false,
      onWarning: c.warn,
      releaseOnSignals: false,
    });
    try {
      await c.sweepBallast(ballastRunDir(c.lockPath), c.warn);
      await c.sweepEngines(ballastRunDir(c.lockPath), c.warn);
      const stop = (options.keepAwake ?? c.keepAwake ?? preventSleep)(c.warn);
      try {
        return await executeMatrix(matrix, cells, c, signal, options);
      } finally {
        stop();
      }
    } finally {
      await lock.release();
    }
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

function deathMessage(failures: readonly StoredFailure[]): string {
  return failures
    .map(
      ({ document, path: file }) =>
        `${document.configuration.workload}: ${document.reasons[0]}, see ${file}`,
    )
    .join('; ');
}

async function executeMatrix(
  matrix: Matrix,
  selected: readonly number[],
  c: BenchCollaborators,
  signal: AbortSignal,
  options: Options,
) {
  const { out } = matrix;
  const history = await readRecords(out);
  const deaths = await readFailures(out);
  await mkdir(out, { recursive: true });
  const journal = await openMatrixJournal(out, c.timestamp);
  const summaries: CellSummary[] = [];
  const held: Held[] = [];
  const hold = (record: BenchRecord, onSealed?: Held['onSealed']) =>
    held.push({ record, ...(onSealed ? { onSealed } : {}) });
  let calibration: Calibration = {};
  const failures: string[] = [];
  // Cells with the same recipe, executable and model digests share one sizing pass (P0-32).
  const sizeCache: SizeCache = new Map();
  const memoryBaseline: MemoryBaseline = {};
  const appendLog = (line: object) =>
    appendFile(
      join(out, 'matrix-log.jsonl'),
      JSON.stringify({ ...line, at: c.timestamp() }) + '\n',
    );
  async function log(index: number, error: unknown) {
    signal.throwIfAborted();
    const message = redactHome(error instanceof Error ? error.message : String(error), c.home);
    await appendLog({ index, message });
    c.warn((index < 0 ? 'matrix canary' : 'matrix cell ' + (index + 1)) + ': ' + message);
    return message;
  }
  const store: typeof c.writeRecord = async (dir, record) => {
    const file = await c.writeRecord(dir, record);
    // Newest first, as `readRecords` returns them: later passes count this row.
    history.unshift(record);
    return file;
  };
  const retry = options.retryCrashed ?? false;
  const crashOf = (cell: Cell) =>
    retry ? undefined : journal.crashed.find((entry) => entry.cell === canonicalSha256(cell));
  /** One measurement with its journal entry and time limit. */
  async function attempt<T>(
    cell: Cell,
    index: number,
    pass: number,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    signal.throwIfAborted();
    const close = await journal.start({ index, pass, cell: canonicalSha256(cell) });
    const limit = new AbortController();
    const minutes = matrix.maxCellMinutes;
    const cancel =
      minutes === undefined
        ? undefined
        : (options.startTimer ?? startTimeout)(minutes * 60_000, () =>
            limit.abort(new Error(`stopped after ${minutes} minutes (maxCellMinutes)`)),
          );
    try {
      return await work(AbortSignal.any([signal, limit.signal]));
    } catch (error) {
      // The runner has stopped the engine and released the ballast by now, or says why not.
      const reason: unknown = limit.signal.reason;
      if (signal.aborted || !(reason instanceof Error) || error === reason) throw error;
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(detail === reason.message ? detail : `${reason.message}: ${detail}`, {
        cause: error,
      });
    } finally {
      cancel?.();
      await close();
    }
  }
  /**
   * Measures the workloads that have fewer than `count` valid rows; null when none has. An
   * engine that ended under this configuration is an answer: it is not started again, unless
   * `again` is set. With `buffer` every workload is measured and its rows are held back.
   */
  async function measure(
    cell: Cell,
    signal: AbortSignal,
    { buffer = false, count = 1, again = false },
  ): Promise<Measured | null> {
    signal.throwIfAborted();
    const flags = flagsOf(cell, out);
    const session = await c.openEngine(resolve(cell.recipe), engineOptions(cell));
    const model = await c.describeModel(resolve(cell.model));
    signal.throwIfAborted();
    const required = (flags.workloads ?? DEFAULT_WORKLOADS).filter((name) =>
      fitsContext(WORKLOADS[name], flags.ctx),
    );
    const expected = new Map<keyof typeof WORKLOADS, string>();
    if (
      !buffer &&
      !options.fresh &&
      (history.length || deaths.length) &&
      session.build?.executableSha256 &&
      session.version
    ) {
      const host = await c.probeHost();
      for (const name of required)
        expected.set(name, configuration(flags, session, host, model.sha256, name).id);
    }
    const calibrated = failures.length === 0 && calibrationReasons(calibration).length === 0;
    const earlier: BenchRecord[] = [];
    const known: StoredFailure[] = [];
    const todo = required.filter((name) => {
      const id = expected.get(name);
      if (id === undefined) return true;
      const own = history.filter((r) => r.configuration?.id === id);
      const rows = own.filter(
        (r) =>
          calibrated &&
          r.validity.status === 'valid' &&
          (!matrix.aa || r.validity.aa !== undefined) &&
          (!matrix.canary || r.validity.canary?.recipeId === calibration.canary?.recipeId) &&
          r.workload.name === name &&
          r.engine.recipeId === session.recipeId,
      );
      if (rows.length >= count) {
        earlier.push(rows[0]!);
        return false;
      }
      const latest = own[0];
      const death = deaths.find(
        ({ document }) =>
          document.configuration.id === id &&
          (!latest || Date.parse(latest.createdAt) <= Date.parse(document.createdAt)),
      );
      if (!death || again) return true;
      known.push(death);
      return false;
    });
    for (const { document, path: file } of known)
      c.warn(`${document.configuration.workload}: engine ended before, see ${file}`);
    if (!buffer && todo.length === 0)
      return known.length === 0 ? null : { records: earlier, failures: [], known, earlier: true };
    const wanted = todo.length < required.length ? { ...flags, workloads: todo } : flags;
    const base = calibratedValidityPhase(calibration, c.validity);
    const result = await runLocked(
      { flags: wanted, command: cellCommand(wanted), signal },
      {
        ...c,
        writeRecord: store,
        openEngine: async () => session,
        describeModel: async () => model,
        validity: buffer
          ? c.validity
          : async (context) => {
              const v = await base(context);
              return v.status === 'done'
                ? { status: 'done', report: withReasons(v.report, failures) }
                : v;
            },
      },
      buffer ? hold : undefined,
      sizeCache,
      memoryBaseline,
    );
    deaths.unshift(...result.failures);
    return { records: [...earlier, ...result.records], failures: result.failures, known };
  }
  // Seal calibration rows only after the session verdict is known.
  async function flush() {
    for (const { record, onSealed } of held) {
      signal.throwIfAborted();
      const { schema: _schema, id: _id, hash: _hash, ...input } = record;
      const validity = withReasons(withCalibration(record.validity, calibration), failures);
      const final = buildRecord({ ...input, validity });
      await store(out, final);
      if (validity.status === 'valid') await onSealed?.(final.id);
    }
    held.length = 0;
  }
  /** What an earlier run left open in this cell, as the log says it. */
  const crashText = ({ pass, startedAt }: JournalEntry) =>
    `the bench or the Mac stopped in this cell (pass ${pass}, started ${startedAt}); ` +
    'skipped, --retry-crashed runs it';

  // A/A needs a cell that can run: the first selected one that did not stop an earlier run.
  const aaIndex = matrix.aa ? selected.find((index) => !crashOf(matrix.cells[index]!)) : undefined;
  const seed = matrix.seed ?? drawSeed();
  const steps = matrixSteps(selected, { ...matrix, seed })
    // The two A/A measurements are the first two passes of their cell.
    .filter(({ index, pass }) => index !== aaIndex || pass > 2);
  const shuffled = matrix.order === 'shuffled';
  await appendLog({
    order: matrix.order,
    ...(shuffled ? { seed } : {}),
    passes: matrix.passes,
    ...(aaIndex === undefined ? {} : { aa: aaIndex }),
    steps,
  });
  if (shuffled) c.warn(`matrix order: shuffled, seed ${seed}`);

  if (matrix.canary) {
    try {
      const canary = await canaryCell(matrix);
      if (!canary) throw new Error('missing canary');
      const crash = crashOf(canary.cell);
      if (crash) throw new Error(crashText(crash));
      const measured = await attempt(canary.cell, -1, 1, (limited) =>
        measure(canary.cell, limited, { buffer: true }),
      );
      if (measured?.failures.length) throw new Error(deathMessage(measured.failures));
      const row = measured?.records[0];
      if (!row || row.validity.status !== 'valid') throw new Error('invalid canary measurement');
      calibration = { canary: canaryCheck(row, canary.reference) };
    } catch (error) {
      failures.push('canary: ' + (await log(-1, error)));
    }
  }
  if (aaIndex !== undefined) {
    const cell = matrix.cells[aaIndex]!;
    const started = c.now();
    const summary = { index: aaIndex, pass: 1, attempts: 2 };
    const half = (pass: number) =>
      attempt(cell, aaIndex, pass, (limited) => measure(cell, limited, { buffer: true }));
    let died = false;
    try {
      const pair = [await half(1), await half(2)];
      const a = pair[0]?.records;
      const b = pair[1]?.records;
      died = pair.some((m) => m?.failures.length);
      if (died) throw new Error(deathMessage(pair.flatMap((m) => m?.failures ?? [])));
      if (!a || !b || a.length === 0 || a.length !== b.length) throw new Error('incomplete A/A');
      const pairs = a.map((r, i) => aaCalibration(r, b[i]!));
      const worst = pairs.reduce((x, y) => (x.spreadPct >= y.spreadPct ? x : y));
      calibration = { ...calibration, aa: worst };
      if ([...a, ...b].some((r) => r.validity.status !== 'valid'))
        failures.push('invalid A/A measurement');
      summaries.push({
        ...summary,
        status:
          failures.length || withCalibration(a[0]!.validity, calibration).status === 'INVALID'
            ? 'INVALID'
            : 'valid',
        elapsedMs: c.now() - started,
      });
    } catch (error) {
      const message = await log(aaIndex, error);
      failures.push('A/A: ' + message);
      summaries.push({
        ...summary,
        ...(died || error instanceof EnforcementRequiredError
          ? { status: 'INVALID', ...(died ? {} : { error: message }) }
          : { status: 'error', error: message }),
        elapsedMs: c.now() - started,
      });
    }
  }
  await flush();
  /** Measures what the cell lacks to have `count` valid rows per workload. */
  async function runCell(
    { index, pass }: MatrixStep,
    count: number,
    before?: CellSummary,
  ): Promise<CellSummary> {
    const cell = matrix.cells[index]!;
    const started = c.now();
    const done = (status: CellSummary['status'], measured: boolean, error?: string) => ({
      index,
      pass,
      status,
      attempts: (before?.attempts ?? 0) + (measured ? 1 : 0),
      elapsedMs: (before?.elapsedMs ?? 0) + c.now() - started,
      ...(error === undefined ? {} : { error }),
    });
    try {
      const measured = await attempt(cell, index, pass, (limited) =>
        measure(cell, limited, { count, again: before !== undefined }),
      );
      if (!measured) return done('resumed', false);
      const { records: rows, failures: ended, known, earlier } = measured;
      if (ended.length) await log(index, deathMessage(ended));
      const valid = rows.filter((r) => r.validity.status === 'valid').length;
      const complete = !ended.length && !known.length && valid === rows.length;
      return done(valid === 0 ? 'INVALID' : complete ? 'valid' : 'mixed', !earlier);
    } catch (error) {
      // A cap that is not in force is a refused measurement, not a broken cell.
      const status = error instanceof EnforcementRequiredError ? 'INVALID' : 'error';
      return done(status, true, await log(index, error));
    }
  }
  const reported = new Set<number>();
  for (const step of steps) {
    const crash = crashOf(matrix.cells[step.index]!);
    if (!crash) {
      summaries.push(await runCell(step, step.pass));
      continue;
    }
    const error = crashText(crash);
    if (!reported.has(step.index)) await log(step.index, error);
    reported.add(step.index);
    summaries.push({ ...step, status: 'crashed', attempts: 0, elapsedMs: 0, error });
  }
  if (options.redoInvalid)
    for (const [i, s] of summaries.entries())
      if (s.status === 'INVALID' || s.status === 'mixed')
        // Rows of later passes count too, so the goal is the whole number of passes.
        summaries[i] = await runCell(s, matrix.passes, s);
  signal.throwIfAborted();
  return summaries;
}
