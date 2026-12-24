import { latencySummary } from '../workloads/statistics.ts';
import { canonicalSha256 } from '@memfit/contracts';
import { REFERENCE_MIN_PCT } from '../phases/cache/residency.ts';
import { randomUUID } from 'node:crypto';
import { configuration, type buildIdentity } from './identity.ts';
import { engineCap } from './types.ts';
import { homedir, freemem, loadavg } from 'node:os';
import { resolve } from 'node:path';
import type {
  BenchRecord,
  HostReport,
  MemorySeries,
  ParityReport,
  VersionCheck,
} from '@memfit/contracts';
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
  buildRecord,
  deriveLabels,
  describeModel,
  invalidValidity,
  redactHome,
  redactHomeDeep,
  writeRecord,
  type ModelInfo,
  type RecordInput,
} from '../record/index.ts';
import { monitorThermal, severity, settle, waitForPoll } from './evidence.ts';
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
  WORKLOAD_NAMES,
  WORKLOADS,
  type WorkloadName,
} from '../workloads/index.ts';
import { openRecipeEngine } from './engine.ts';
import { sizingPass, type SizeCache } from './sizing.ts';
import type { BenchFlags, CacheStateName, PhaseContext } from './types.ts';

export * from './types.ts';
export {
  freeLoopbackPort,
  openRecipeEngine,
  recordedArgv,
  type RecipeEngineOptions,
} from './engine.ts';
export { sizingPass, type SizeCache, type SizingResult } from './sizing.ts';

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
  launch(
    values: LaunchValues,
    signal?: AbortSignal,
    onStart?: (pid: number) => void,
  ): Promise<LaunchedEngine>;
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
  /**
   * Ends and removes orphaned ballast in `runDir` (P0-31). Called once the lock is held and
   * before the first pre-flight; throws when an orphan cannot be ended.
   */
  readonly sweepBallast: (runDir: string, warn: (message: string) => void) => Promise<SweepResult>;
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
    sweepBallast: (runDir, warn) => sweepOrphanedBallast(runDir, realSweepTools({ warn })),
  };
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
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  try {
    await collaborators.sweepBallast(ballastRunDir(collaborators.lockPath), collaborators.warn);
    return await runLocked(options, collaborators);
  } finally {
    await lock.release();
  }
}

/**
 * Runs every selected workload, one at a time. First the sizing pass (P0-32) for the sized
 * workloads, before any pre-flight. Then per workload: validity phase, cache phase, engine
 * launch, sampler start, warm-up and repetitions, sampler stop, parity phase, engine stop,
 * then one sealed record written to `flags.out`. A matrix passes `sizes` to reuse them.
 */
export async function runLocked(
  options: BenchRunOptions,
  collaborators: BenchCollaborators,
  defer?: (record: BenchRecord, onSealed?: (id: string) => Promise<void>) => void,
  sizeCache?: SizeCache,
): Promise<BenchRun> {
  const { flags, signal } = options;
  const c = collaborators;
  const modelPath = resolve(flags.model);
  const model = await c.describeModel(modelPath);
  const session = await c.openEngine(resolve(flags.recipe));

  const capMib = engineCap(flags);

  const selected = flags.workloads ?? WORKLOAD_NAMES;
  const skipped = selected.filter((name) => !fitsContext(WORKLOADS[name], flags.ctx));
  const records: BenchRecord[] = [];
  const paths: string[] = [];
  const launchValues = {
    model: modelPath,
    ctx: flags.ctx,
    ...(capMib === undefined ? {} : { capMib }),
  };
  const sizing = await sizingPass({
    session,
    values: launchValues,
    names: selected.filter((name) => !skipped.includes(name)),
    modelSha256: model.sha256,
    now: c.now,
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
    const cold = cacheState === 'cold';
    const count = cold ? flags.reps : 1;
    const runCycle = async (index: number) => {
      signal?.throwIfAborted();
      const available = index === 0 ? freeBytes : c.freeMemory();
      const cache = await c.cache({ ...context, freeBytes: available, warn: c.warn });
      // The `--enforced` ballast goes after the engine, however the launch or the run ends.
      const releaseBallast = cache.status === 'done' ? cache.report.release : undefined;

      const stopThermal = monitorThermal(c.probeThermal);
      let launchStart = c.now();
      const stopSampling = new AbortController();
      let sampled: Promise<MemorySeries> | undefined;
      const observe = (pid: number) => {
        const pending = c.sampler(pid, {
          intervalMs: c.sampleIntervalMs,
          signal: stopSampling.signal,
          modelFile: modelPath,
          ...(cache.status === 'done' && cache.report.minimumWiredBytes !== undefined
            ? { minimumWiredBytes: cache.report.minimumWiredBytes }
            : {}),
        });
        // Launch may still be awaiting readiness when the sampler rejects.
        void pending.catch(() => undefined);
        return pending;
      };
      const engine = await session
        .launch(launchValues, signal, (pid) => {
          launchStart = c.now();
          sampled = observe(pid);
        })
        .catch(async (error: unknown) => {
          stopSampling.abort();
          await sampled?.catch(() => undefined);
          await stopThermal();
          await releaseBallast?.();
          throw error;
        });
      const engineStartMs = c.now() - launchStart;

      let inRun;
      const apiBase = joinUrl(engine.baseUrl, session.basePath);
      const observedSpawn = sampled !== undefined;
      let memory: MemorySeries;
      let run;
      let parity;
      try {
        sampled ??= observe(engine.pid);
        try {
          run = await runWorkload(spec, {
            apiBase,
            reps: cold ? 1 : flags.reps,
            offset: index,
            cache: cacheState,
            now: c.now,
            requestTimeoutMs: c.requestTimeoutMs,
            ...(size === undefined ? {} : { size }),
            ...(signal === undefined ? {} : { signal }),
          });
        } finally {
          stopSampling.abort();
          const series = await sampled;
          memory = {
            ...series,
            startupCovered:
              observedSpawn && series.samples.some((point) => point.tMs < engineStartMs),
          };
        }
        // Without --parity the comparison is not requested: no call, no reason, no parity field.
        parity =
          flags.parity && index === count - 1
            ? await c.parity({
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
            : undefined;
      } finally {
        try {
          inRun = await stopThermal();
          await engine.stop();
        } finally {
          await releaseBallast?.();
        }
      }

      const cacheReport: CacheReport =
        cache.status === 'done'
          ? cache.report
          : {
              cache: {
                state: cold ? 'warm' : cacheState,
                residencyBeforePct: null,
                method: 'none',
              },
              enforcement: { mode: 'unenforced', freeBytes: available },
            };

      return { cache, cacheReport, engine, engineStartMs, run, memory, inRun, parity, launchStart };
    };

    const first = await runCycle(0);
    const cycles = [first];
    for (let i = 1; i < count; i++) cycles.push(await runCycle(i));
    const { parity, engine } = cycles.at(-1) ?? first;
    const inRun = { ...first.inRun };
    const memory: MemorySeries = { ...first.memory, samples: [] };
    if (memory.quality) {
      const combined = { ...memory.quality };
      for (const cycle of cycles.slice(1)) {
        const q = cycle.memory.quality;
        if (!q) {
          delete memory.quality;
          break;
        }
        combined.maxGapMs = Math.max(combined.maxGapMs, q.maxGapMs);
        combined.missingSamples += q.missingSamples;
        combined.polls += q.polls;
        combined.residentPolls += q.residentPolls;
        if (combined.residentHz === undefined || q.residentHz === undefined)
          delete combined.residentHz;
        else combined.residentHz = Math.min(combined.residentHz, q.residentHz);
        if (combined.residentMaxGapMs === undefined || q.residentMaxGapMs === undefined)
          delete combined.residentMaxGapMs;
        else combined.residentMaxGapMs = Math.max(combined.residentMaxGapMs, q.residentMaxGapMs);
        if (q.ballastVerified === false) combined.ballastVerified = false;
        else if (q.ballastVerified === null && combined.ballastVerified !== false)
          combined.ballastVerified = null;
      }
      if (memory.quality) memory.quality = combined;
    }
    memory.treeChanges = cycles.reduce((n, t) => n + (t.memory.treeChanges ?? 0), 0);
    memory.startupCovered = cycles.every((t) => t.memory.startupCovered);
    const cacheReport = { ...first.cacheReport };
    const reasons: string[] = [];
    for (const trial of cycles) {
      const { cache, cacheReport: report, memory: series } = trial;
      if (trial !== first) inRun.thermalSamples += trial.inRun.thermalSamples;
      if (severity(trial.inRun.thermalWorst) > severity(inRun.thermalWorst))
        inRun.thermalWorst = trial.inRun.thermalWorst;
      if (cache.status === 'not-run') reasons.push(cache.reason);
      else reasons.push(...(report.reasons ?? []));
      if (cold && report.cache.state !== 'cold') cacheReport.cache = report.cache;
      if (report.enforcement.mode === 'unenforced' || !report.enforcement.wiredVerified)
        cacheReport.enforcement = report.enforcement;
      if (series.source === 'rss-proxy' || memory.source === 'footprint')
        memory.source = series.source;
      if (series.residency === 'unknown') memory.residency = 'unknown';
      memory.hz = Math.min(memory.hz, series.hz);
      memory.peakCp6Bytes = Math.max(memory.peakCp6Bytes, series.peakCp6Bytes);
      for (const sample of series.samples)
        memory.samples.push({
          ...sample,
          tMs: sample.tMs + (trial.launchStart - first.launchStart),
        });
    }
    if (inRun.thermalWorst !== 'nominal') reasons.unshift(`thermal in run: ${inRun.thermalWorst}`);
    if (session.versionCheck === 'out-of-range')
      reasons.unshift(versionRangeReason(session.version ?? 'unknown', session.versions ?? '?'));
    if (validity.status === 'not-run') reasons.unshift(validity.reason);
    if (size?.reason) reasons.push(size.reason);
    if (parity?.status === 'not-run') reasons.push(parity.reason);
    if (flags.enforcedGb !== undefined && cycles.some((t) => t.cache.status === 'not-run')) {
      reasons.push(`enforcement: ${flags.enforcedGb} GB requested, not applied`);
    }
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

    // Redacted here and not earlier: the phases above need the absolute tool paths.
    const input: RecordInput = {
      executionId: randomUUID(),
      configuration: configuration(flags, session, host, model.sha256, name),
      createdAt: c.timestamp(),
      command: [...options.command],
      host,
      engine: {
        recipeId: session.recipeId,
        version: session.version ?? 'unknown',
        ...(session.versionCheck === undefined ? {} : { versionCheck: session.versionCheck }),
        argv: [...engine.argv],
      },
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
      timing,
      validity: { ...validityReport, inRun },
      labels: deriveLabels(cacheReport.enforcement, memory),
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
  return { records, paths, skipped };
}
