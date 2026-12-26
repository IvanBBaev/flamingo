import { configuration } from './identity.ts';
import { spawn } from 'node:child_process';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import {
  benchRecordSchema,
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
import { runLocked, type BenchCollaborators, type SizeCache } from './index.ts';
import { CACHE_STATES, type BenchFlags } from './types.ts';

const path = z.string().trim().min(1);
const cellSchema = z
  .strictObject({
    recipe: path,
    model: path,
    ctx: z.int().positive().default(32768),
    reps: z.int().positive().default(3),
    cache: z.enum(CACHE_STATES).optional(),
    enforcedGb: z.number().positive().optional(),
    capMib: z.int().positive().optional(),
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
  );
export const matrixSchema = z.strictObject({
  out: path,
  cells: z.array(cellSchema).nonempty(),
  aa: z.boolean().default(false),
  canary: z.strictObject({ recipe: path, reference: path }).optional(),
});
export type Matrix = z.infer<typeof matrixSchema>;
type Cell = Matrix['cells'][number];
export type CellSummary = {
  index: number;
  status: 'valid' | 'mixed' | 'INVALID' | 'resumed' | 'error';
  attempts: number;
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
    ...(cache ? { cache } : {}),
    ...(enforcedGb ? { enforcedGb } : {}),
    ...(capMib ? { capMib } : {}),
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
  if (flags.cache) argv.push('--cache', flags.cache);
  if (flags.enforcedGb) argv.push('--enforced', String(flags.enforcedGb));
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

export async function previewMatrix(matrix: Matrix, c: BenchCollaborators) {
  const canary = await canaryCell(matrix);
  const plans: DryRunPlan[] = [];
  for (const cell of matrix.cells) plans.push(await dryRun(flagsOf(cell, matrix.out), c));
  const check = canary ? await dryRun(flagsOf(canary.cell, matrix.out), c) : undefined;
  const scheduled = [...(check ? [check] : []), ...plans, ...(matrix.aa ? [plans[0]!] : [])];
  // Each plan's sizing pass counts once; cells that reuse sizes make this an upper bound.
  const times = scheduled.flatMap((p) => [
    p.sizing.estimateMs,
    ...p.workloads.filter((w) => !w.skip).map((w) => w.estimateMs),
  ]);
  const totalMs = times.includes(null) ? null : times.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  return {
    plans,
    canary: check,
    aa: matrix.aa,
    totalMs,
    valid: scheduled.every((p) => p.status === 'valid'),
  };
}

function preventSleep(warn: (s: string) => void) {
  if (process.platform !== 'darwin') return () => {};
  const child = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], {
    stdio: 'ignore',
  });
  child.on('error', (e) => warn('caffeinate: ' + e.message));
  return () => {
    child.kill();
  };
}

type Measured = {
  readonly records: readonly BenchRecord[];
  readonly failures: readonly StoredFailure[];
  /** Everything comes from an earlier run; nothing was measured. */
  readonly earlier?: boolean;
};
type Held = { record: BenchRecord; onSealed?: (id: string) => Promise<void> };
type Options = {
  wait?: boolean;
  redoInvalid?: boolean;
  signal?: AbortSignal;
  keepAwake?: typeof preventSleep;
};

export async function runMatrix(
  matrix: Matrix,
  c: BenchCollaborators,
  options: Options = {},
): Promise<CellSummary[]> {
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
      const stop = (options.keepAwake ?? preventSleep)(c.warn);
      try {
        return await executeMatrix(matrix, c, signal, options.redoInvalid ?? false);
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
  c: BenchCollaborators,
  signal: AbortSignal,
  redo: boolean,
) {
  const { out } = matrix;
  const history = await readRecords(out);
  const deaths = await readFailures(out);
  await mkdir(out, { recursive: true });
  const summaries: CellSummary[] = [];
  const held: Held[] = [];
  const hold = (record: BenchRecord, onSealed?: Held['onSealed']) =>
    held.push({ record, ...(onSealed ? { onSealed } : {}) });
  let calibration: Calibration = {};
  const failures: string[] = [];
  // Cells with the same recipe, executable and model digests share one sizing pass (P0-32).
  const sizeCache: SizeCache = new Map();
  async function log(index: number, error: unknown) {
    signal.throwIfAborted();
    const message = redactHome(error instanceof Error ? error.message : String(error), c.home);
    await appendFile(
      join(out, 'matrix-log.jsonl'),
      JSON.stringify({ index, message, at: c.timestamp() }) + '\n',
    );
    c.warn((index < 0 ? 'matrix canary' : 'matrix cell ' + (index + 1)) + ': ' + message);
    return message;
  }
  /** Null when every workload has a valid row; `again` measures a known engine death anew. */
  async function measure(cell: Cell, buffer: boolean, again = false): Promise<Measured | null> {
    signal.throwIfAborted();
    const flags = flagsOf(cell, out);
    const command = cellCommand(flags);
    const session = await c.openEngine(resolve(cell.recipe));
    const model = await c.describeModel(resolve(cell.model));
    signal.throwIfAborted();
    const required = (flags.workloads ?? DEFAULT_WORKLOADS).filter((name) =>
      fitsContext(WORKLOADS[name], flags.ctx),
    );
    const expected = new Map<keyof typeof WORKLOADS, string>();
    if (
      !buffer &&
      (history.length || deaths.length) &&
      session.build?.executableSha256 &&
      session.version
    ) {
      const host = await c.probeHost();
      for (const name of required)
        expected.set(name, configuration(flags, session, host, model.sha256, name).id);
    }
    const calibrated = failures.length === 0 && calibrationReasons(calibration).length === 0;
    const earlier = required.map((name) => {
      const row =
        calibrated &&
        history.find(
          (r) =>
            r.validity.status === 'valid' &&
            (!matrix.aa || r.validity.aa !== undefined) &&
            (!matrix.canary || r.validity.canary?.recipeId === calibration.canary?.recipeId) &&
            r.workload.name === name &&
            r.engine.recipeId === session.recipeId &&
            r.configuration !== undefined &&
            r.configuration.id === expected.get(name),
        );
      const id = expected.get(name);
      const latest = history.find(
        (r) => r.configuration !== undefined && r.configuration.id === id,
      );
      const death = deaths.find(
        ({ document }) =>
          document.configuration.id === id &&
          (!latest || Date.parse(latest.createdAt) <= Date.parse(document.createdAt)),
      );
      return row ? { records: [row], failures: [] } : death && { records: [], failures: [death] };
    });
    // An engine that ended under this configuration is an answer: it is not started again.
    if (!buffer && earlier.length > 0 && earlier.every((e) => e !== undefined)) {
      const known = earlier.flatMap((e) => e.failures);
      if (known.length === 0) return null;
      if (!again) {
        for (const { document, path: file } of known)
          c.warn(`${document.configuration.workload}: engine ended in an earlier run, see ${file}`);
        return { records: earlier.flatMap((e) => e.records), failures: known, earlier: true };
      }
    }
    const base = calibratedValidityPhase(calibration, c.validity);
    const result = await runLocked(
      { flags, command, signal },
      {
        ...c,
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
    );
    return { records: result.records, failures: result.failures };
  }
  // Seal calibration rows only after the session verdict is known.
  async function flush() {
    for (const { record, onSealed } of held) {
      signal.throwIfAborted();
      const { schema: _schema, id: _id, hash: _hash, ...input } = record;
      const validity = withReasons(withCalibration(record.validity, calibration), failures);
      const final = buildRecord({ ...input, validity });
      await c.writeRecord(out, final);
      if (validity.status === 'valid') await onSealed?.(final.id);
    }
    held.length = 0;
  }
  if (matrix.canary) {
    try {
      const canary = await canaryCell(matrix);
      if (!canary) throw new Error('missing canary');
      const measured = await measure(canary.cell, true);
      if (measured?.failures.length) throw new Error(deathMessage(measured.failures));
      const row = measured?.records[0];
      if (!row || row.validity.status !== 'valid') throw new Error('invalid canary measurement');
      calibration = { canary: canaryCheck(row, canary.reference) };
    } catch (error) {
      failures.push('canary: ' + (await log(-1, error)));
    }
  }
  if (matrix.aa) {
    const first = matrix.cells[0]!;
    let died = false;
    try {
      const pair = [await measure(first, true), await measure(first, true)];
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
        index: 0,
        attempts: 2,
        status:
          failures.length || withCalibration(a[0]!.validity, calibration).status === 'INVALID'
            ? 'INVALID'
            : 'valid',
      });
    } catch (error) {
      const message = await log(0, error);
      failures.push('A/A: ' + message);
      summaries.push(
        died
          ? { index: 0, status: 'INVALID', attempts: 2 }
          : { index: 0, status: 'error', attempts: 2, error: message },
      );
    }
  }
  await flush();
  async function runCell(index: number, attempts: number, again = false): Promise<CellSummary> {
    try {
      const measured = await measure(matrix.cells[index]!, false, again);
      if (!measured) return { index, status: 'resumed', attempts: attempts - 1 };
      const { records: rows, failures: ended, earlier } = measured;
      if (ended.length && !earlier) await log(index, deathMessage(ended));
      return {
        index,
        status:
          !ended.length && rows.length && rows.every((r) => r.validity.status === 'valid')
            ? 'valid'
            : rows.some((r) => r.validity.status === 'valid')
              ? 'mixed'
              : 'INVALID',
        attempts: earlier ? attempts - 1 : attempts,
      };
    } catch (error) {
      return { index, status: 'error', attempts, error: await log(index, error) };
    }
  }
  for (let i = matrix.aa ? 1 : 0; i < matrix.cells.length; i++) summaries.push(await runCell(i, 1));
  if (redo)
    for (const s of summaries)
      if (s.status === 'INVALID' || s.status === 'mixed')
        summaries[s.index] = await runCell(s.index, s.attempts + 1, true);
  signal.throwIfAborted();
  return summaries;
}
