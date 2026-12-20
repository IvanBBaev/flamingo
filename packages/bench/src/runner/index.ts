import { engineCap } from './types.ts';
import { homedir, freemem, loadavg } from 'node:os';
import { resolve } from 'node:path';
import type { BenchRecord, HostReport, MemorySeries, ParityReport } from '@memfit/contracts';
import { defaultClock, joinUrl, type Clock } from '../client/index.ts';
import { cachePhase, type CachePhase, type CacheReport } from '../phases/cache/index.ts';
import { parityPhase, type ParityPhase } from '../phases/parity/index.ts';
import { acquireBenchLock, defaultLockPath } from '../lock/index.ts';
import {
  inRunReasons,
  validityPhase,
  withReasons,
  type ValidityPhase,
} from '../phases/validity/index.ts';
import {
  buildRecord,
  deriveLabels,
  describeModel,
  invalidValidity,
  redactHome,
  writeRecord,
  type ModelInfo,
} from '../record/index.ts';
import { monitorThermal, settle, waitForPoll } from './evidence.ts';
import { probeHost, probeThermal } from '@memfit/host-probe';
import {
  DEFAULT_SAMPLE_INTERVAL_MS,
  fakeSampler,
  footprintSampler,
  type Sampler,
} from '../sampling/index.ts';
import {
  fitsContext,
  runWorkload,
  WORKLOAD_NAMES,
  WORKLOADS,
  type WorkloadName,
} from '../workloads/index.ts';
import { openRecipeEngine } from './engine.ts';
import type { BenchFlags, CacheStateName, PhaseContext } from './types.ts';

export * from './types.ts';
export {
  freeLoopbackPort,
  openRecipeEngine,
  recordedArgv,
  type RecipeEngineOptions,
} from './engine.ts';

/** Values the runner hands to an engine launch (the recipe placeholders it controls). */
export type LaunchValues = {
  readonly model: string;
  readonly ctx: number;
  readonly capMib?: number;
};

/** A started engine. `baseUrl` is the server root; the runner appends the recipe's basePath. */
export type LaunchedEngine = {
  readonly baseUrl: string;
  readonly pid: number;
  /** The argv the engine was started with. */
  readonly argv: readonly string[];
  stop(): Promise<void>;
};

/** One recipe, opened: its identity and a way to start it with given values. */
export type EngineSession = {
  readonly recipeId: string;
  /** Probed engine version, or null if the probe found none. */
  readonly version: string | null;
  /** Path prefix of the OpenAI routes, e.g. `/v1`. */
  readonly basePath: string;
  readonly logprobs: boolean;
  launch(values: LaunchValues, signal?: AbortSignal, onStart?: () => void): Promise<LaunchedEngine>;
};

export type OpenEngine = (recipePath: string) => Promise<EngineSession>;

/** Everything the runner touches outside itself; each one is replaceable in tests. */
export type BenchCollaborators = {
  readonly openEngine: OpenEngine;
  readonly wait: typeof waitForPoll;
  readonly probeThermal: () => Promise<string>;
  readonly probeHost: () => Promise<HostReport>;
  readonly sampler: Sampler;
  readonly sampleIntervalMs: number;
  /** Monotonic clock of the HTTP client. */
  readonly now: Clock;
  /** Wall clock for `createdAt`. */
  readonly timestamp: () => string;
  readonly freeMemory: () => number;
  readonly loadAvg1: () => number;
  readonly describeModel: (path: string) => Promise<ModelInfo>;
  readonly writeRecord: typeof writeRecord;
  readonly home: string;
  readonly validity: ValidityPhase;
  readonly cache: CachePhase;
  readonly parity: ParityPhase;
  readonly requestTimeoutMs: number;
  /** `bench.lock` path (ADR 0002 §6); one bench run per machine. */
  readonly lockPath: string;
  /** Warnings that do not stop the run (stale lock taken over, waiting for the lock). */
  readonly warn: (message: string) => void;
};

export type BenchRunOptions = {
  readonly flags: BenchFlags;
  /** The argv that started the run, e.g. `['memfit', 'bench', '--recipe', ...]`. */
  readonly command: readonly string[];
  readonly signal?: AbortSignal;
};

export type BenchRun = {
  readonly records: readonly BenchRecord[];
  readonly paths: readonly string[];
  /** Workloads left out because they do not fit into `--ctx`. */
  readonly skipped: readonly WorkloadName[];
};

export const DEFAULT_REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * The real collaborators: recipes from `@memfit/recipes`, the host from `@memfit/host-probe`,
 * wall and monotonic clocks, the `footprint` CP6 sampler and `~/.memfit/bench.lock`.
 */
export function defaultCollaborators(): BenchCollaborators {
  return {
    openEngine: (recipePath) => openRecipeEngine(recipePath),
    probeHost: () => probeHost(),
    probeThermal,
    wait: waitForPoll,
    sampler: footprintSampler,
    sampleIntervalMs: DEFAULT_SAMPLE_INTERVAL_MS,
    now: defaultClock,
    timestamp: () => new Date().toISOString(),
    freeMemory: freemem,
    loadAvg1: () => loadavg()[0] ?? 0,
    describeModel,
    writeRecord,
    home: homedir(),
    validity: validityPhase,
    cache: cachePhase,
    parity: parityPhase,
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    lockPath: defaultLockPath(homedir()),
    warn: (message) => process.stderr.write(`memfit bench: ${message}\n`),
  };
}

/**
 * Runs `memfit bench` under `bench.lock`: a second run waits (`flags.wait`) or fails with
 * `BenchLockBusyError`. The lock is released when the run ends, however it ends.
 */
export async function runBench(
  options: BenchRunOptions,
  collaborators: BenchCollaborators,
): Promise<BenchRun> {
  const lock = await acquireBenchLock({
    path: collaborators.lockPath,
    wait: options.flags.wait === true,
    onWarning: collaborators.warn,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  try {
    return await runLocked(options, collaborators);
  } finally {
    await lock.release();
  }
}

/**
 * Runs every selected workload, one at a time. Per workload: validity phase, cache phase,
 * engine launch, sampler start, warm-up and repetitions, sampler stop, parity phase, engine
 * stop, then one sealed record written to `flags.out`.
 */
export async function runLocked(
  options: BenchRunOptions,
  collaborators: BenchCollaborators,
  defer?: (record: BenchRecord, onSealed?: (id: string) => Promise<void>) => void,
): Promise<BenchRun> {
  const { flags, signal } = options;
  const c = collaborators;
  const modelPath = resolve(flags.model);
  const model = await c.describeModel(modelPath);
  const session = await c.openEngine(resolve(flags.recipe));

  const command = options.command.map((arg) => redactHome(arg, c.home));
  const capMib = engineCap(flags);

  const selected = flags.workloads ?? WORKLOAD_NAMES;
  const skipped = selected.filter((name) => !fitsContext(WORKLOADS[name], flags.ctx));
  const records: BenchRecord[] = [];
  const paths: string[] = [];

  for (const name of selected) {
    if (skipped.includes(name)) continue;
    signal?.throwIfAborted();
    const spec = WORKLOADS[name];
    const cacheState: CacheStateName = flags.cache ?? spec.defaultCache;
    // A no-sample run is already invalid. Avoid waiting on ambient load in that mode.
    const { host, loadAvg1, settleMs } =
      c.sampler === fakeSampler && c.wait === waitForPoll
        ? { host: await c.probeHost(), loadAvg1: c.loadAvg1(), settleMs: 0 }
        : await settle(c, signal);
    const context: PhaseContext = {
      flags,
      workload: name,
      cacheState,
      host,
      modelPath,
      ...(signal === undefined ? {} : { signal }),
    };
    const freeBytes = c.freeMemory();

    const validity = await c.validity({ ...context, freeBytes, loadAvg1, settleMs });
    const cache = await c.cache({ ...context, freeBytes, warn: c.warn });
    // The `--enforced` ballast goes after the engine, however the launch or the run ends.
    const releaseBallast = cache.status === 'done' ? cache.report.release : undefined;

    const stopThermal = monitorThermal(c.probeThermal);
    let launchStart = c.now();
    const engine = await session
      .launch(
        { model: modelPath, ctx: flags.ctx, ...(capMib === undefined ? {} : { capMib }) },
        signal,
        () => {
          launchStart = c.now();
        },
      )
      .catch(async (error: unknown) => {
        await stopThermal();
        await releaseBallast?.();
        throw error;
      });
    const engineStartMs = c.now() - launchStart;

    let inRun;
    const apiBase = joinUrl(engine.baseUrl, session.basePath);
    const stopSampling = new AbortController();
    let memory: MemorySeries;
    let run;
    let parity;
    try {
      const sampled = c.sampler(engine.pid, {
        intervalMs: c.sampleIntervalMs,
        signal: stopSampling.signal,
        modelFile: modelPath,
      });
      try {
        run = await runWorkload(spec, {
          apiBase,
          reps: flags.reps,
          cache: cacheState,
          now: c.now,
          requestTimeoutMs: c.requestTimeoutMs,
          ...(signal === undefined ? {} : { signal }),
        });
      } finally {
        stopSampling.abort();
        memory = await sampled;
      }
      // Without --parity the comparison is not requested: no call, no reason, no parity field.
      parity = flags.parity
        ? await c.parity({
            ...context,
            apiBase,
            logprobs: session.logprobs,
            recipeId: session.recipeId,
            engineVersion: session.version ?? 'unknown',
            argv: engine.argv.map((arg) => redactHome(arg, c.home)),
            modelSha256: model.sha256,
            // What the cache phase reached, not what was asked for: only a run that really is
            // in the `reference` state may become the parity reference.
            ...(cache.status === 'done' ? { establishedCacheState: cache.report.cache.state } : {}),
          })
        : undefined;
    } finally {
      try {
        inRun = await stopThermal();
        await engine.stop();
      } finally {
        await releaseBallast?.();
      }
    }

    const reasons: string[] = [];
    if (inRun.thermalWorst !== 'nominal') reasons.push(`thermal in run: ${inRun.thermalWorst}`);
    if (validity.status === 'not-run') reasons.push(validity.reason);
    if (cache.status === 'not-run') reasons.push(cache.reason);
    if (cache.status === 'done') reasons.push(...(cache.report.reasons ?? []));
    if (parity?.status === 'not-run') reasons.push(parity.reason);
    if (flags.enforcedGb !== undefined && cache.status === 'not-run') {
      reasons.push(`enforcement: ${flags.enforcedGb} GB requested, not applied`);
    }
    const cacheReport: CacheReport =
      cache.status === 'done'
        ? cache.report
        : {
            cache: { state: cacheState, residencyBeforePct: null, method: 'none' },
            enforcement: { mode: 'unenforced', freeBytes },
          };
    // In-run rule (ADR 0002 §2): swap delta 0 and pressure `normal` while sampling.
    reasons.push(...inRunReasons(memory, host.swapUsedBytes));
    const validityReport =
      validity.status === 'done'
        ? withReasons(validity.report, reasons)
        : invalidValidity(reasons, {
            acPower: host.power === 'ac',
            thermal: host.thermal,
            freeBytes,
            swapStartBytes: host.swapUsedBytes,
            settleMs,
            loadAvg1,
          });
    const parityReport: ParityReport | undefined =
      parity?.status === 'done' ? parity.report : undefined;

    const record = buildRecord({
      createdAt: c.timestamp(),
      command: [...command],
      host,
      engine: {
        recipeId: session.recipeId,
        version: session.version ?? 'unknown',
        argv: engine.argv.map((arg) => redactHome(arg, c.home)),
      },
      model,
      workload: {
        name,
        promptSha256: run.promptSha256,
        maxTokens: spec.maxTokens,
        repetitions: flags.reps,
      },
      cache: cacheReport.cache,
      enforcement: cacheReport.enforcement,
      results: run.results,
      memory,
      ...(parityReport === undefined ? {} : { parity: parityReport }),
      timing: { engineStartMs, workloadMs: run.workloadMs },
      validity: { ...validityReport, inRun },
      labels: deriveLabels(cacheReport.enforcement, memory),
    });
    records.push(record);
    const onSealed = parity?.status === 'done' ? parity.onSealed : undefined;
    if (defer) defer(record, onSealed);
    else {
      paths.push(await c.writeRecord(flags.out, record));
      await onSealed?.(record.id);
    }
  }
  return { records, paths, skipped };
}
