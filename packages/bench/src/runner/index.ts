import { busiestProcesses, type BusyProcess } from './busiest.ts';
import { latencySummary } from '../workloads/statistics.ts';
import { canonicalSha256 } from '@memfit/contracts';
import { REFERENCE_MIN_PCT } from '../phases/cache/residency.ts';
import { randomUUID } from 'node:crypto';
import { configuration, type buildIdentity } from './identity.ts';
import { engineCap, engineOptions, unusedCapReason } from './types.ts';
import { homedir, freemem, loadavg } from 'node:os';
import { resolve } from 'node:path';
import type {
  BenchRecord,
  HostReport,
  MemorySeries,
  ParityReport,
  VersionCheck,
} from '@memfit/contracts';
import { mergeSeries } from '@memfit/footprint';
import { versionRangeReason } from '@memfit/recipes';
import { defaultClock, joinUrl, type Clock } from '../client/index.ts';
import { cachePhase, type CachePhase, type CacheReport } from '../phases/cache/index.ts';
import { parityPhase, type ParityPhase } from '../phases/parity/index.ts';
import { acquireBenchLock, defaultLockPath } from '../lock/index.ts';
import {
  ballastRunDir,
  realSweepTools,
  sweepOrphanedBallast,
  type SweepResult,
} from '../phases/cache/sweep.ts';
import {
  inRunReasons,
  validityPhase,
  withReasons,
  type ValidityPhase,
} from '../phases/validity/index.ts';
import {
  buildFailure,
  buildRecord,
  deriveLabels,
  describeModel,
  invalidValidity,
  modelAtContext,
  redactHome,
  redactHomeDeep,
  writeFailure,
  writeRecord,
  type DescribedModel,
  type RecordInput,
  type StoredFailure,
} from '../record/index.ts';
import { monitorThermal, severity, settle, waitForPoll, type MemoryBaseline } from './evidence.ts';
import { probeHost, probeThermal } from '@memfit/host-probe';
import {
  DEFAULT_SAMPLE_INTERVAL_MS,
  fakeSampler,
  footprintSampler,
  type Sampler,
} from '../sampling/index.ts';
import {
  fitsContext,
  promptTarget,
  runWorkload,
  promptSha256,
  workloadPrompts,
  summarize,
  requestEvidence,
  DEFAULT_WORKLOADS,
  WORKLOADS,
  type WorkloadName,
} from '../workloads/index.ts';
import {
  describeExit,
  engineDeath,
  EngineDeathError,
  NO_SAMPLES,
  type EngineExit,
  type FailurePhase,
} from './death.ts';
import {
  clockReader,
  preventSleep,
  sleepReason,
  type ClockPair,
  type KeepAwake,
  type ReadClocks,
} from './awake.ts';
import { EnforcementRequiredError, requireEnforcement } from './enforced.ts';
import { openRecipeEngine, type RecipeEngineOptions } from './engine.ts';
import { guardSession, lastOutput, withOutput } from './guarded.ts';
import { jetsamReader, type JetsamReason } from './jetsam.ts';
import { sweepLeftoverEngines } from './leftover.ts';
import { askServedModel, servedModelReason, UNKNOWN_MODEL } from './served.ts';
import { sizingPass, type SizeCache } from './sizing.ts';
import type { BenchFlags, CacheStateName, PhaseContext } from './types.ts';
import { waitUntilValid } from './when-valid.ts';

export * from './types.ts';
export {
  freeLoopbackPort,
  openRecipeEngine,
  recordedArgv,
  type RecipeEngineOptions,
} from './engine.ts';
export { LeftoverEngineError } from './leftover.ts';
export { preventSleep, type ClockPair, type KeepAwake, type ReadClocks };
export { EnforcementRequiredError };
export { EngineDeathError, type EngineExit } from './death.ts';
export { jetsamReader, parseJetsamReport, type JetsamReason } from './jetsam.ts';
export { formatRunSummary, runSummarySchema, summarizeRun, type RunSummary } from './summary.ts';
export { PreflightTimeoutError, WHEN_VALID_MINUTES } from './when-valid.ts';
export { formatBusiest, formatThresholds, loadFails, type BusyProcess } from './busiest.ts';
export { sizingPass, type SizeCache, type SizingDeath, type SizingResult } from './sizing.ts';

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
  /** Settles when the engine process ends; absent when its exit status cannot be seen. */
  readonly exited?: Promise<EngineExit>;
  /** The last stderr output, unredacted; absent when it cannot be seen. */
  readonly stderrTail?: () => string;
  /** Refines the way the engine ended with what the system recorded about it. */
  readonly classify?: (exit: EngineExit) => Promise<EngineExit>;
  stop(): Promise<void>;
};

/** One recipe, opened: its identity and a way to start it with given values. */
export type EngineSession = {
  readonly build?: Awaited<ReturnType<typeof buildIdentity>>;
  readonly recipeId: string;
  /** Probed engine version, or null if the probe found none. */
  readonly version: string | null;
  /** The recipe's `versions` range or description (P0-30). */
  readonly versions?: string;
  /** `version` against `versions`; an `out-of-range` answer makes every record INVALID. */
  readonly versionCheck?: VersionCheck;
  /** Path prefix of the OpenAI routes, e.g. `/v1`. */
  readonly basePath: string;
  readonly logprobs: boolean;
  /** Whether the recipe passes `${capMib}` to its engine; absent when not known. */
  readonly usesCapMib?: boolean;
  launch(
    values: LaunchValues,
    signal?: AbortSignal,
    onStart?: (pid: number) => void,
  ): Promise<LaunchedEngine>;
};

export type OpenEngine = (
  recipePath: string,
  options?: Pick<RecipeEngineOptions, 'cwd'>,
) => Promise<EngineSession>;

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
  readonly describeModel: (path: string) => Promise<DescribedModel>;
  /** The model a ready engine says it serves; asked once per launch, before the workload. */
  readonly servedModel: typeof askServedModel;
  readonly writeRecord: typeof writeRecord;
  readonly home: string;
  readonly validity: ValidityPhase;
  readonly cache: CachePhase;
  readonly parity: ParityPhase;
  readonly requestTimeoutMs: number;
  /** Asked about an engine that was killed: did the system end it for memory? */
  readonly jetsamReason: JetsamReason;
  /** `bench.lock` path (ADR 0002 §6); one bench run per machine. */
  readonly lockPath: string;
  /** Warnings that do not stop the run (stale lock taken over, waiting for the lock). */
  readonly warn: (message: string) => void;
  /**
   * One line per phase and per repetition; absent where nobody reads them (a matrix, `--quiet`).
   * Never called between the start and the end of a measured request.
   */
  readonly progress?: (message: string) => void;
  /**
   * The busiest processes for the terminal, never for a record or a plan. `defaultCollaborators`
   * leaves it out, so that no test reads the real process list; `liveCollaborators` has it.
   */
  readonly busiest?: () => Promise<readonly BusyProcess[]>;
  /**
   * Ends and removes orphaned ballast in `runDir` (P0-31). Called once the lock is held and
   * before the first pre-flight; throws when an orphan cannot be ended.
   */
  readonly sweepBallast: (runDir: string, warn: (message: string) => void) => Promise<SweepResult>;
  /**
   * Ends the engines a killed bench left behind, by their notes in `runDir` (P0-60). Called right
   * after `sweepBallast`; throws `LeftoverEngineError` when one cannot be ended.
   */
  readonly sweepEngines: (runDir: string, warn: (message: string) => void) => Promise<unknown>;
  /** Read before and after each workload, to see whether the system slept in between. */
  readonly clocks: ReadClocks;
  /**
   * Keeps the Mac awake for the whole run. Absent in `defaultCollaborators`, so that a test that
   * builds on them starts no helper; `liveCollaborators` has it.
   */
  readonly keepAwake?: KeepAwake;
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
  /** Workloads without a record because their engine ended (P0-58), already written. */
  readonly failures: readonly StoredFailure[];
  /** Workloads left out because they do not fit into `--ctx`. */
  readonly skipped: readonly WorkloadName[];
};

/** What a failure document needs to know about the end of one engine. */
type Death = {
  readonly phase: FailurePhase;
  readonly exit: EngineExit;
  readonly argv: readonly string[];
  readonly memory: MemorySeries;
  readonly launchStart: number;
  readonly cache: Pick<CacheReport, 'cache' | 'enforcement'>;
  readonly reasons: readonly string[];
  readonly stderrTail: string;
  /** What the engine said it serves; absent when it ended before it was asked. */
  readonly servedModel?: string;
};

/** Leaves a launch cycle whose engine ended, after the engine and the ballast are gone. */
class CycleDeath extends Error {
  readonly death: Death;

  constructor(death: Death) {
    super(`engine ended in ${death.phase}: ${describeExit(death.exit)}`);
    this.death = death;
  }
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * The real collaborators: recipes from `@memfit/recipes`, the host from `@memfit/host-probe`,
 * wall and monotonic clocks, the `footprint` CP6 sampler and `~/.memfit/bench.lock`.
 */
export function defaultCollaborators(): BenchCollaborators {
  return {
    openEngine: (recipePath, engineOptions) => openRecipeEngine(recipePath, engineOptions),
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
    servedModel: askServedModel,
    writeRecord,
    home: homedir(),
    validity: validityPhase,
    cache: cachePhase,
    parity: parityPhase,
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    jetsamReason: jetsamReader(),
    lockPath: defaultLockPath(homedir()),
    warn: (message) => process.stderr.write(`memfit bench: ${message}\n`),
    sweepBallast: (runDir, warn) => sweepOrphanedBallast(runDir, realSweepTools({ warn })),
    sweepEngines: (runDir, warn) => sweepLeftoverEngines(runDir, warn),
    clocks: clockReader(),
  };
}

/** What the CLI runs with: the real collaborators and the helper that prevents sleep. */
export function liveCollaborators(): BenchCollaborators {
  return { ...defaultCollaborators(), keepAwake: preventSleep, busiest: busiestProcesses };
}

/**
 * Runs `memfit bench` under `bench.lock`: a second run waits (`flags.wait`) or fails with
 * `BenchLockBusyError`. Orphaned ballast is swept once the lock is held. The lock is released
 * when the run ends, however it ends.
 */
export async function runBench(
  options: BenchRunOptions,
  collaborators: BenchCollaborators,
): Promise<BenchRun> {
  const lock = await acquireBenchLock({
    path: collaborators.lockPath,
    wait: options.flags.wait === true,
    onWarning: collaborators.warn,
    // A caller with a signal of its own ends the run in order: engine, ballast, then the lock.
    ...(options.signal === undefined ? {} : { signal: options.signal, releaseOnSignals: false }),
  });
  try {
    const runDir = ballastRunDir(collaborators.lockPath);
    await collaborators.sweepBallast(runDir, collaborators.warn);
    await collaborators.sweepEngines(runDir, collaborators.warn);
    const letSleep = collaborators.keepAwake?.(collaborators.warn);
    try {
      const { flags, signal } = options;
      if (flags.whenValidMinutes !== undefined) {
        const names = flags.workloads ?? DEFAULT_WORKLOADS;
        const first = names.find((name) => fitsContext(WORKLOADS[name], flags.ctx)) ?? 'sustained';
        await waitUntilValid(collaborators, flags, first, flags.whenValidMinutes, signal);
      }
      return await runLocked(options, collaborators);
    } finally {
      letSleep?.();
    }
  } finally {
    await lock.release();
  }
}

/**
 * Runs every selected workload, one at a time. First the sizing pass (P0-32) for the sized
 * workloads, before any pre-flight. Then per workload: validity phase, cache phase, engine
 * launch, sampler start, warm-up and repetitions, sampler stop, parity phase, engine stop,
 * then one sealed record written to `flags.out`. A matrix passes `sizeCache` to reuse them
 * and `memoryBaseline` so that every cell waits for the memory before the first one.
 * A workload whose engine ends gets a failure document instead, and the next one still runs.
 */
export async function runLocked(
  options: BenchRunOptions,
  collaborators: BenchCollaborators,
  defer?: (record: BenchRecord, onSealed?: (id: string) => Promise<void>) => void,
  sizeCache?: SizeCache,
  memoryBaseline: MemoryBaseline = {},
): Promise<BenchRun> {
  const { flags, signal } = options;
  const c = collaborators;
  const modelPath = resolve(flags.model);
  const model = await modelAtContext(await c.describeModel(modelPath), flags.ctx);
  const session = guardSession(await c.openEngine(resolve(flags.recipe), engineOptions(flags)), c);

  const capMib = engineCap(flags);
  if (flags.capMib !== undefined && session.usesCapMib === false)
    c.warn(unusedCapReason(session.recipeId, flags.capMib));

  const selected = flags.workloads ?? DEFAULT_WORKLOADS;
  const skipped = selected.filter((name) => !fitsContext(WORKLOADS[name], flags.ctx));
  const records: BenchRecord[] = [];
  const paths: string[] = [];
  const failures: StoredFailure[] = [];
  const launchValues = {
    model: modelPath,
    ctx: flags.ctx,
    ...(capMib === undefined ? {} : { capMib }),
  };
  const sample = (pid: number, stop: AbortSignal, minimumWiredBytes?: number) => {
    const pending = c.sampler(pid, {
      intervalMs: c.sampleIntervalMs,
      signal: stop,
      modelFile: modelPath,
      ...(minimumWiredBytes === undefined ? {} : { minimumWiredBytes }),
    });
    // Launch may still be awaiting readiness when the sampler rejects.
    void pending.catch(() => undefined);
    return pending;
  };
  const recordFailure = async (name: WorkloadName, host: HostReport, death: Death) => {
    const document = buildFailure(
      redactHomeDeep(
        {
          executionId: randomUUID(),
          configuration: configuration(flags, session, host, model.sha256, name),
          createdAt: c.timestamp(),
          command: [...options.command],
          host,
          engine: engineIdentity(session, death.argv, death.servedModel),
          model,
          cache: death.cache.cache,
          enforcement: death.cache.enforcement,
          phase: death.phase,
          exit: death.exit,
          memory: death.memory,
          ...(death.stderrTail === '' ? {} : { stderrTail: death.stderrTail }),
          reasons: [
            ...new Set([
              `engine ended in ${death.phase}: ${describeExit(death.exit)}`,
              ...death.reasons,
            ]),
          ],
        },
        c.home,
      ),
    );
    failures.push({ document, path: await writeFailure(flags.out, document) });
  };
  /** The sizing engine starts before any cache phase, so the cap is tried out for it. */
  const tryEnforcement = async (): Promise<void> => {
    const outcome = await c.cache({
      flags,
      workload: selected.find((name) => !skipped.includes(name)) ?? 'sustained',
      cacheState: 'warm',
      host: await c.probeHost(),
      modelPath,
      freeBytes: c.freeMemory(),
      warn: c.warn,
      ...(signal === undefined ? {} : { signal }),
    });
    if (outcome.status === 'done') await outcome.report.release?.();
    requireEnforcement(flags, outcome);
  };
  const sizing = await sizingPass({
    beforeLaunch: async () => {
      c.progress?.('sizing pass');
      if (flags.requireEnforced === true && flags.enforcedGb !== undefined) await tryEnforcement();
    },
    observe: sample,
    session,
    values: launchValues,
    names: selected.filter((name) => !skipped.includes(name)),
    modelSha256: model.sha256,
    now: c.now,
    home: c.home,
    requestTimeoutMs: c.requestTimeoutMs,
    ...(sizeCache === undefined ? {} : { cache: sizeCache }),
    ...(signal === undefined ? {} : { signal }),
  });

  for (const name of selected) {
    if (skipped.includes(name)) continue;
    signal?.throwIfAborted();
    const spec = WORKLOADS[name];
    const size = sizing.sizes.get(name);
    const cacheState: CacheStateName = flags.cache ?? spec.defaultCache;
    if (sizing.death?.names.includes(name)) {
      await recordFailure(name, await c.probeHost(), {
        ...sizing.death,
        launchStart: 0,
        cache: notRunCacheReport(cacheState, c.freeMemory()),
        reasons: [
          'the engine ended in the sizing pass, before the cache phase',
          ...(flags.enforcedGb === undefined
            ? []
            : [`enforcement: ${flags.enforcedGb} GB requested, not applied`]),
        ],
      });
      continue;
    }
    c.progress?.(`${name}: pre-flight`);
    // A no-sample run is already invalid. Avoid waiting on ambient load in that mode.
    const { host, loadAvg1, settleMs } =
      c.sampler === fakeSampler && c.wait === waitForPoll
        ? { host: await c.probeHost(), loadAvg1: c.loadAvg1(), settleMs: 0 }
        : await settle(c, signal, memoryBaseline);
    const context: PhaseContext = {
      flags,
      workload: name,
      cacheState,
      host,
      modelPath,
      ...(signal === undefined ? {} : { signal }),
    };
    const freeBytes = c.freeMemory();
    const clocks = await c.clocks();

    const validity = await c.validity({ ...context, freeBytes, loadAvg1, settleMs });
    if (validity.status === 'done' && validity.report.status !== 'valid')
      c.progress?.(`${name}: pre-flight INVALID: ${validity.report.reasons.join('; ')}`);
    const cold = cacheState === 'cold';
    const count = cold ? flags.reps : 1;
    const runCycle = async (index: number) => {
      signal?.throwIfAborted();
      const say = (message: string) =>
        c.progress?.(`${name}${count > 1 ? ` launch ${index + 1}/${count}` : ''}: ${message}`);
      const available = index === 0 ? freeBytes : c.freeMemory();
      say(`cache phase (${cacheState})`);
      const cache = await c.cache({ ...context, freeBytes: available, warn: c.warn });
      // The `--enforced` ballast goes after the engine, however the launch or the run ends.
      const releaseBallast = cache.status === 'done' ? cache.report.release : undefined;
      try {
        requireEnforcement(flags, cache);
      } catch (error) {
        await releaseBallast?.();
        throw error;
      }

      say('engine start');
      const stopThermal = monitorThermal(c.probeThermal);
      let launchStart = c.now();
      const stopSampling = new AbortController();
      let sampled: Promise<MemorySeries> | undefined;
      const observe = (pid: number) =>
        sample(
          pid,
          stopSampling.signal,
          cache.status === 'done' ? cache.report.minimumWiredBytes : undefined,
        );
      const cacheReport: CacheReport =
        cache.status === 'done' ? cache.report : notRunCacheReport(cacheState, available);
      let served: { readonly name: string; readonly reason?: string } | undefined;
      const died = (
        phase: FailurePhase,
        exit: EngineExit,
        argv: readonly string[],
        series: MemorySeries,
        stderrTail: string,
      ) =>
        new CycleDeath({
          phase,
          exit,
          argv,
          memory: series,
          stderrTail,
          launchStart,
          cache: cacheReport,
          ...(served === undefined ? {} : { servedModel: served.name }),
          reasons: [
            ...(count > 1 ? [`cold trial ${index + 1} of ${count}`] : []),
            ...(cache.status === 'not-run' ? [cache.reason] : (cache.report.reasons ?? [])),
            ...(cache.status === 'not-run' && flags.enforcedGb !== undefined
              ? [`enforcement: ${flags.enforcedGb} GB requested, not applied`]
              : []),
            ...(served?.reason === undefined ? [] : [served.reason]),
          ],
        });
      const engine = await session
        .launch(launchValues, signal, (pid) => {
          launchStart = c.now();
          sampled = observe(pid);
        })
        .catch(async (error: unknown) => {
          stopSampling.abort();
          const series = (await sampled?.catch(() => undefined)) ?? NO_SAMPLES;
          await stopThermal();
          await releaseBallast?.();
          if (signal?.aborted || !(error instanceof EngineDeathError)) throw error;
          const memory = { ...series, startupCovered: series.samples.length > 0 };
          throw died('launch', error.exit, error.argv, memory, error.stderrTail);
        });
      const engineStartMs = c.now() - launchStart;
      say(`engine ready after ${(engineStartMs / 1000).toFixed(1)} s, measuring`);

      let inRun;
      const apiBase = joinUrl(engine.baseUrl, session.basePath);
      const observedSpawn = sampled !== undefined;
      let memory: MemorySeries;
      let run: Awaited<ReturnType<typeof runWorkload>> | undefined;
      let parity;
      try {
        sampled ??= observe(engine.pid);
        // After readiness and before the workload starts its clock: no timing includes it.
        const reported = await c.servedModel(apiBase, modelPath, signal);
        const reason = await servedModelReason(reported, modelPath);
        served = { name: reported ?? UNKNOWN_MODEL, ...(reason === undefined ? {} : { reason }) };
        let measuring = false;
        let failed: { readonly error: unknown } | undefined;
        run = await runWorkload(spec, {
          apiBase,
          reps: cold ? 1 : flags.reps,
          offset: index,
          cache: cacheState,
          now: c.now,
          onRequest: (kind) => {
            measuring = kind === 'measured';
          },
          requestTimeoutMs: c.requestTimeoutMs,
          ...(size === undefined ? {} : { size }),
          ...(signal === undefined ? {} : { signal }),
        }).catch((error: unknown) => {
          failed = { error };
          return undefined;
        });
        stopSampling.abort();
        const series = await sampled.catch((error: unknown) => {
          if (run !== undefined) throw error;
          return NO_SAMPLES;
        });
        memory = {
          ...series,
          startupCovered:
            observedSpawn && series.samples.some((point) => point.tMs < engineStartMs),
        };
        if (run === undefined) {
          const error = failed?.error;
          const exit = signal?.aborted ? null : await engineDeath(engine, error);
          if (exit === null) {
            throw signal?.aborted ? error : await withOutput(error, engine, c.home);
          }
          // The warm-up is the first request, and only a `warm` run sends one.
          const phase = cacheState === 'warm' && !measuring ? 'warm-up' : 'measure';
          throw died(phase, exit, engine.argv, memory, await lastOutput(engine, c.home));
        }
        // Printed only now: a line between two repetitions could disturb the second one.
        run.results.perRep.forEach((value, i) =>
          c.progress?.(`${name}: repetition ${index + i + 1}/${flags.reps}: ${value} ${spec.unit}`),
        );
        // Without --parity the comparison is not requested: no call, no reason, no parity field.
        if (flags.parity && index === count - 1) {
          say('parity phase');
          let parityError: { readonly error: unknown } | undefined;
          parity = await c
            .parity({
              ...context,
              apiBase,
              logprobs: session.logprobs,
              recipeId: session.recipeId,
              engineVersion: session.version ?? 'unknown',
              argv: engine.argv.map((arg) => redactHome(arg, c.home)),
              modelSha256: model.sha256,
              buildSha256: canonicalSha256({ build: session.build, version: session.version }),
              // What the cache phase reached, not what was asked for: only a run that really is
              // in the `reference` state may become the parity reference.
              ...(cache.status === 'done'
                ? { establishedCacheState: cache.report.cache.state }
                : {}),
            })
            .catch((error: unknown) => {
              parityError = { error };
              return undefined;
            });
          // The phase turns a failed request into `not-run`, so a dead engine hides behind it.
          if (parity?.status !== 'done') {
            const error = parityError?.error;
            const exit = signal?.aborted ? null : await engineDeath(engine, error);
            if (exit !== null) {
              const output = await lastOutput(engine, c.home);
              throw died('parity', exit, engine.argv, memory, output);
            }
            if (parity === undefined) {
              throw signal?.aborted ? error : await withOutput(error, engine, c.home);
            }
          }
        }
      } finally {
        try {
          inRun = await stopThermal();
          await engine.stop();
        } finally {
          await releaseBallast?.();
        }
      }

      return {
        cache,
        cacheReport,
        engine,
        engineStartMs,
        run,
        memory,
        inRun,
        parity,
        launchStart,
        served,
      };
    };

    const cycles: Awaited<ReturnType<typeof runCycle>>[] = [];
    let death: Death | undefined;
    try {
      for (let i = 0; i < count; i++) cycles.push(await runCycle(i));
    } catch (error) {
      if (!(error instanceof CycleDeath)) throw error;
      death = error.death;
    }
    const slept = sleepReason(clocks, await c.clocks());
    if (death !== undefined) {
      const trials = [...cycles, death];
      const start = trials[0]?.launchStart ?? 0;
      const memory = mergeSeries(
        trials.map((t) => ({ series: t.memory, offsetMs: t.launchStart - start })),
      );
      await recordFailure(name, host, {
        ...death,
        memory,
        reasons: [...death.reasons, ...(slept === undefined ? [] : [slept])],
      });
      continue;
    }
    const first = cycles[0];
    if (first === undefined) throw new Error('no launch cycle ran');
    const { parity, engine } = cycles.at(-1) ?? first;
    // Of several launches, the one that served another model is the one to name.
    const { served } = cycles.find((t) => t.served.reason !== undefined) ?? first;
    const inRun = { ...first.inRun };
    const memory = mergeSeries(
      cycles.map((trial) => ({
        series: trial.memory,
        offsetMs: trial.launchStart - first.launchStart,
      })),
    );
    const cacheReport = { ...first.cacheReport };
    const reasons: string[] = [];
    for (const trial of cycles) {
      const { cache, cacheReport: report } = trial;
      if (trial !== first) inRun.thermalSamples += trial.inRun.thermalSamples;
      if (severity(trial.inRun.thermalWorst) > severity(inRun.thermalWorst))
        inRun.thermalWorst = trial.inRun.thermalWorst;
      if (cache.status === 'not-run') reasons.push(cache.reason);
      else reasons.push(...(report.reasons ?? []));
      if (cold && report.cache.state !== 'cold') cacheReport.cache = report.cache;
      if (report.enforcement.mode === 'unenforced' || !report.enforcement.wiredVerified)
        cacheReport.enforcement = report.enforcement;
    }
    if (inRun.thermalWorst !== 'nominal') reasons.unshift(`thermal in run: ${inRun.thermalWorst}`);
    if (session.versionCheck === 'out-of-range')
      reasons.unshift(versionRangeReason(session.version ?? 'unknown', session.versions ?? '?'));
    if (validity.status === 'not-run') reasons.unshift(validity.reason);
    if (size?.reason) reasons.push(size.reason);
    for (const { served } of cycles) if (served.reason !== undefined) reasons.push(served.reason);
    if (parity?.status === 'not-run') reasons.push(parity.reason);
    if (flags.enforcedGb !== undefined && cycles.some((t) => t.cache.status === 'not-run')) {
      reasons.push(`enforcement: ${flags.enforcedGb} GB requested, not applied`);
    }
    if (slept !== undefined) reasons.push(slept);
    reasons.push(...inRunReasons(memory, host.swapUsedBytes));
    if (flags.parity && cacheState === 'reference' && parity?.status === 'done') {
      if (!session.build?.executableSha256 || !session.version || session.version === 'unknown')
        reasons.push('parity: unknown reference build');
      if (capMib !== undefined || cacheReport.enforcement.mode !== 'unenforced')
        reasons.push('parity: reference must be uncapped');
      if (
        cacheReport.cache.state !== 'reference' ||
        (cacheReport.cache.residencyBeforePct ?? 0) < REFERENCE_MIN_PCT ||
        memory.residency !== 'vmtouch' ||
        !memory.samples.length ||
        memory.samples.some(
          (sample) =>
            sample.modelResidentBytes === null ||
            sample.modelResidentBytes < (model.sizeBytes * REFERENCE_MIN_PCT) / 100,
        ) ||
        memory.quality?.missingSamples !== 0 ||
        memory.quality.residentPolls !== memory.quality.polls
      )
        reasons.push('parity: reference residency incomplete');
      if (!parity.report.pass || first.run.results.perRep.length !== flags.reps)
        reasons.push('parity: incomplete or failed reference');
    }
    const uniqueReasons = [...new Set(reasons)];
    const timing = {
      engineStartMs: cycles.reduce((sum, t) => sum + t.engineStartMs, 0),
      workloadMs: cycles.reduce((sum, t) => sum + t.run.workloadMs, 0),
      ...(sizing.ms === null ? {} : { sizingMs: sizing.ms }),
      ...(cold
        ? {
            coldTrials: cycles.flatMap((t) =>
              t.run.requests.map((request) => ({
                ...request,
                engineStartMs: t.engineStartMs,
                cache: t.cacheReport.cache,
                enforcement: t.cacheReport.enforcement,
              })),
            ),
          }
        : {}),
    };
    const validityReport =
      validity.status === 'done'
        ? withReasons(validity.report, uniqueReasons)
        : invalidValidity(uniqueReasons, {
            acPower: host.power === 'ac',
            thermal: host.thermal,
            freeBytes,
            swapStartBytes: host.swapUsedBytes,
            settleMs,
            loadAvg1,
          });
    const reported = cycles.flatMap((t) =>
      t.run.promptTokens === null ? [] : [t.run.promptTokens.min, t.run.promptTokens.max],
    );
    const parityReport: ParityReport | undefined =
      parity?.status === 'done' ? parity.report : undefined;

    const requests = requestEvidence(
      cycles.map((t) => t.run),
      size,
    );

    // Redacted here and not earlier: the phases above need the absolute tool paths.
    const input: RecordInput = {
      executionId: randomUUID(),
      configuration: configuration(flags, session, host, model.sha256, name),
      createdAt: c.timestamp(),
      command: [...options.command],
      host,
      engine: engineIdentity(session, engine.argv, served.name),
      model,
      workload: {
        name,
        promptSha256: cold
          ? promptSha256(workloadPrompts(spec, flags.reps, cacheState, 0, size?.words))
          : first.run.promptSha256,
        maxTokens: spec.maxTokens,
        repetitions: flags.reps,
        prompt: {
          nominalCtx: spec.nominalCtx,
          target: promptTarget(spec),
          tokensMin: reported.length ? Math.min(...reported) : null,
          tokensMax: reported.length ? Math.max(...reported) : null,
        },
      },
      cache: cacheReport.cache,
      enforcement: cacheReport.enforcement,
      results: cold
        ? summarize(
            cycles.flatMap((t) => t.run.results.perRep),
            spec.unit,
          )
        : first.run.results,
      memory,
      ...(parityReport === undefined ? {} : { parity: parityReport }),
      latency: latencySummary(
        cycles.flatMap((t) => t.run.latencies),
        name === 'sustained',
      ),
      ...(requests === undefined ? {} : { requests }),
      timing,
      validity: { ...validityReport, inRun },
      labels: deriveLabels(cacheReport.enforcement, memory, host),
    };
    const record = buildRecord(redactHomeDeep(input, c.home));
    records.push(record);
    const onSealed =
      record.validity.status === 'valid' && parity?.status === 'done' ? parity.onSealed : undefined;
    if (defer) defer(record, onSealed);
    else {
      paths.push(await c.writeRecord(flags.out, record));
      await onSealed?.(record.id);
    }
  }
  return { records, paths, failures, skipped };
}

function engineIdentity(
  session: EngineSession,
  argv: readonly string[],
  servedModel?: string,
): BenchRecord['engine'] {
  return {
    recipeId: session.recipeId,
    version: session.version ?? 'unknown',
    ...(session.versionCheck === undefined ? {} : { versionCheck: session.versionCheck }),
    argv: [...argv],
    ...(servedModel === undefined ? {} : { servedModel }),
  };
}

/** The cache and enforcement of a launch the cache phase did not prepare. */
function notRunCacheReport(state: CacheStateName, freeBytes: number): CacheReport {
  return {
    cache: { state: state === 'cold' ? 'warm' : state, residencyBeforePct: null, method: 'none' },
    enforcement: { mode: 'unenforced', freeBytes },
  };
}
