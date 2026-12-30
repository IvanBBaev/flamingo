import type { BenchFailure, BenchRecord, MemorySeries, ValidityReport } from '@memfit/contracts';
import type { PhaseContext, PhaseOutcome } from '../../runner/types.ts';

/** Context of the validity phase: the preflight numbers the runner already collected. */
export type ValidityContext = PhaseContext & {
  readonly freeBytes: number;
  readonly settleMs?: number;
  readonly loadAvg1: number;
};

/**
 * Validity phase hook: pre-flight checks before a workload. Called first, before the cache
 * phase and before the engine starts.
 */
export type ValidityPhase = (context: ValidityContext) => Promise<PhaseOutcome<ValidityReport>>;

const MIB = 2 ** 20;
const GIB = 2 ** 30;

export type ValidityThresholds = {
  /** A run on battery is INVALID (power management throttles the chip). */
  readonly requireAcPower: boolean;
  /** A run in Low Power Mode, or with an unreadable mode, is INVALID (it slows the chip on AC). */
  readonly requireLowPowerModeOff: boolean;
  /** The only thermal state a valid run may start in. */
  readonly thermal: string;
  /** Minimum available RAM at the start of a workload (free RAM where that is unreadable). */
  readonly minFreeBytes: number;
  /** A run next to another model server, or with an unreadable process list, is INVALID. */
  readonly requireNoOtherEngines: boolean;
  /** Swap in use at the start; 0 means a run must start from a machine that has not swapped. */
  readonly maxSwapStartBytes: number;
  /** Background load: 1-minute load average per CPU core (performance + efficiency). */
  readonly maxLoadPerCore: number;
  /** Largest allowed swap change during a run, against the swap at its start. */
  readonly maxSwapDeltaBytes: number;
  /** The only memory pressure level allowed during a run. */
  readonly inRunPressure: string;
  /**
   * How far the kernel's footprint peak may be above the sampled one: the larger of this share
   * of the sampled peak, in percent, and `footprintPeakToleranceBytes`.
   */
  readonly footprintPeakTolerancePct: number;
  readonly footprintPeakToleranceBytes: number;
  /** Largest A/A spread (two runs of the same recipe) that still counts as calibrated. */
  readonly aaBoundPct: number;
  /** Largest canary deviation from its reference row, in percent. */
  readonly canaryMaxDeltaPct: number;
};

/**
 * Every threshold that decides whether a run counts. A run that misses one is recorded as
 * `INVALID` with a reason; it is never dropped.
 *
 * Source per value:
 * - `maxSwapDeltaBytes`, `inRunPressure`: ADR 0002 §2 ("swap delta 0 and pressure `normal`
 *   throughout").
 * - `requireAcPower`, `thermal`: the pre-flight list of story P0-05; the strictest reading
 *   (AC only, thermal exactly `nominal` as host-probe reports it).
 * - `requireLowPowerModeOff`: story P0-45. `requireNoOtherEngines`: story P0-46.
 * - `minFreeBytes`, `maxSwapStartBytes`, `maxLoadPerCore`, `aaBoundPct`, `canaryMaxDeltaPct`:
 *   not stated in ADR 0002; conservative values chosen by P0-05 until the X1 calibration
 *   (P0-08) measures better ones. `minFreeBytes` applies to `HostReport.availableBytes`; the
 *   kernel's free page count (`os.freemem`) excludes the file cache, so it reads low on macOS
 *   and decides only where `availableBytes` is missing.
 * - `footprintPeakTolerancePct`, `footprintPeakToleranceBytes`: story P0-47, provisional until
 *   the X1 calibration.
 */
export const VALIDITY_THRESHOLDS: ValidityThresholds = Object.freeze({
  requireAcPower: true,
  requireLowPowerModeOff: true,
  thermal: 'nominal',
  minFreeBytes: 2 * GIB,
  requireNoOtherEngines: true,
  maxSwapStartBytes: 0,
  maxLoadPerCore: 0.25,
  maxSwapDeltaBytes: 0,
  inRunPressure: 'normal',
  footprintPeakTolerancePct: 1,
  footprintPeakToleranceBytes: 64 * MIB,
  aaBoundPct: 5,
  canaryMaxDeltaPct: 5,
});

/** Bytes as MiB for a reason: whole MiB from 10 MiB on, otherwise up to two decimals. */
export function formatMib(bytes: number): string {
  const mib = bytes / MIB;
  return Math.abs(mib) >= 10 ? String(Math.round(mib)) : String(Math.round(mib * 100) / 100);
}

/**
 * The pre-flight verdict for one workload, decided only from the context (no machine reads):
 * AC power, Low Power Mode, thermal state, available RAM, other engines, swap at start and
 * background load.
 */
export function checkPreflight(
  context: ValidityContext,
  thresholds: ValidityThresholds = VALIDITY_THRESHOLDS,
): ValidityReport {
  const { host, freeBytes, loadAvg1 } = context;
  const reasons: string[] = [];
  const acPower = host.power === 'ac';
  if (thresholds.requireAcPower && !acPower) reasons.push('on battery');
  // Absent only in a host report written before the field existed; `probeHost` always sets it.
  const { lowPowerMode } = host;
  if (thresholds.requireLowPowerModeOff) {
    if (lowPowerMode === true) reasons.push('low power mode');
    if (lowPowerMode === null) reasons.push('low power mode unreadable');
  }
  if (host.thermal !== thresholds.thermal) reasons.push(`thermal: ${host.thermal}`);
  // Free RAM is never more than the available RAM, so it is the safe stand-in for it.
  const { availableBytes, otherEngines } = host;
  const [ram, ramBytes] =
    typeof availableBytes === 'number' ? ['available', availableBytes] : ['free', freeBytes];
  if (ramBytes < thresholds.minFreeBytes) {
    reasons.push(
      `${ram} RAM ${formatMib(ramBytes)} MiB below ${formatMib(thresholds.minFreeBytes)} MiB`,
    );
  }
  if (thresholds.requireNoOtherEngines) {
    if (otherEngines === null) reasons.push('other engines unreadable');
    for (const { name, residentBytes } of otherEngines ?? []) {
      reasons.push(`another engine holds memory: ${name} ${(residentBytes / GIB).toFixed(1)} GiB`);
    }
  }
  if (host.swapUsedBytes > thresholds.maxSwapStartBytes) {
    reasons.push(`swap in use at start: ${formatMib(host.swapUsedBytes)} MiB`);
  }
  // Unknown core counts (0) fall back to one core: the strictest limit.
  const cores = Math.max(1, host.cores.perf + host.cores.eff);
  const maxLoad = thresholds.maxLoadPerCore * cores;
  if (!(loadAvg1 <= maxLoad)) {
    reasons.push(
      `background load ${loadAvg1.toFixed(2)} above ${maxLoad.toFixed(2)} (${cores} cores)`,
    );
  }
  return {
    status: reasons.length === 0 ? 'valid' : 'INVALID',
    reasons,
    inRun: { thermalWorst: 'unknown', thermalSamples: 0 },
    preflight: {
      settleMs: context.settleMs ?? 0,
      acPower,
      ...(lowPowerMode === undefined ? {} : { lowPowerMode }),
      thermal: host.thermal,
      freeBytes: Math.max(0, Math.round(freeBytes)),
      ...(availableBytes === undefined ? {} : { availableBytes }),
      swapStartBytes: host.swapUsedBytes,
      loadAvg1: Math.max(0, loadAvg1),
    },
  };
}

/** The real validity phase: pre-flight checks from the context the runner hands over. */
export const validityPhase: ValidityPhase = (context) =>
  Promise.resolve({ status: 'done', report: checkPreflight(context) });

const PRESSURE_RANK = { normal: 0, warn: 1, critical: 2 } as const;

/**
 * The reason for a footprint peak the sampler missed, or `null`. Without both peaks there is
 * nothing to compare and no reason.
 *
 * `kernelPeakBytes` adds the lifetime peak of each process, so it is exact for one process and
 * an upper bound for several. A series does not say how many processes it measured
 * (`treeChanges` is 0 for a tree that always had two), so the rule cannot tell a missed spike
 * from processes that peaked at different times. It rejects both, and the reason says what the
 * kernel value is.
 */
function missedPeakReason(memory: MemorySeries, thresholds: ValidityThresholds): string | null {
  const { kernelPeakBytes: kernel, sampledPeakBytes: sampled } = memory;
  if (kernel === undefined || sampled === undefined) return null;
  const tolerance = Math.max(
    (sampled * thresholds.footprintPeakTolerancePct) / 100,
    thresholds.footprintPeakToleranceBytes,
  );
  if (kernel - sampled <= tolerance) return null;
  return (
    `footprint peak missed between samples: kernel ${formatMib(kernel)} MiB, ` +
    `sampled ${formatMib(sampled)} MiB (kernel adds the peak of each process)`
  );
}

/**
 * The in-run rule (ADR 0002 §2) and the footprint peak check: reasons why a sampled run is INVALID, empty when it is clean.
 * `swapStartBytes` is the swap in use when the run started; every sample is compared with it,
 * so growth during engine start-up counts too. A series without samples cannot prove a clean
 * run and is INVALID.
 */
export function inRunReasons(
  memory: MemorySeries,
  swapStartBytes: number,
  thresholds: ValidityThresholds = VALIDITY_THRESHOLDS,
): string[] {
  if (memory.samples.length === 0) {
    return ['in-run: no memory samples, swap and pressure unverified'];
  }
  const reasons: string[] = [];
  if (
    memory.samples.some(
      (s) => s.swapUsedBytes === null || s.pressure === null || s.compressedBytes === null,
    )
  )
    reasons.push('in-run: incomplete system readings');
  if (memory.quality?.ballastVerified === false)
    reasons.push('enforcement: wired ballast lost or unverified');
  let delta = 0;
  let worst: keyof typeof PRESSURE_RANK = 'normal';
  for (const sample of memory.samples) {
    const sampleDelta = sample.swapUsedBytes === null ? 0 : sample.swapUsedBytes - swapStartBytes;
    if (Math.abs(sampleDelta) > Math.abs(delta)) delta = sampleDelta;
    if (sample.pressure !== null && PRESSURE_RANK[sample.pressure] > PRESSURE_RANK[worst])
      worst = sample.pressure;
  }
  if (Math.abs(delta) > thresholds.maxSwapDeltaBytes) {
    reasons.push(`swap delta ${formatMib(delta)} MiB`);
  }
  if (worst !== thresholds.inRunPressure) reasons.push(`pressure: ${worst}`);
  const missedPeak = missedPeakReason(memory, thresholds);
  if (missedPeak !== null) reasons.push(missedPeak);
  return reasons;
}

/** Adds reasons to a report; any reason makes it INVALID. Keeps preflight, A/A and canary. */
export function withReasons(report: ValidityReport, reasons: readonly string[]): ValidityReport {
  const all = [...report.reasons, ...reasons];
  return { ...report, status: all.length === 0 ? 'valid' : 'INVALID', reasons: all };
}

export type AaCalibration = NonNullable<ValidityReport['aa']>;
export type CanaryCheck = NonNullable<ValidityReport['canary']>;

export const COMPARISONS = [
  'strict',
  'cross-build',
  'cross-machine',
  'cross-budget',
  'cross-engine',
  'cross-quant',
] as const;
export type Comparison = (typeof COMPARISONS)[number];

/** What the recipe decides: the build, and the settings `configuration` reads from its argv. */
const ENGINE_KEYS = [
  'recipe',
  'version',
  'recipe digest',
  'executable',
  'scripts',
  'batch',
  'microbatch',
  'kvK',
  'kvV',
  'offload',
] as const;
/** The digest of the model file; a GGUF embeds its tokenizer, so both are that digest. */
const MODEL_FILE_KEYS = ['model', 'tokenizer'] as const;

/** Vary one dimension at a time. A/A and canary always use strict matching. */
export function comparisonKey(r: BenchRecord, mode: Comparison = 'strict') {
  const c = r.configuration;
  if (!c && mode !== 'strict')
    throw new Error('Cross comparisons require structured configuration');
  const budget = r.enforcement.mode === 'enforced' ? r.enforcement.capBytes : null;
  const fields: Record<string, unknown> = {
    recipe: r.engine.recipeId,
    model: r.model.sha256,
    workload: r.workload.name,
    unit: r.results.unit,
    prompt: r.workload.promptSha256,
    // P0-32: prompts sized to different token targets never compare.
    target: r.workload.prompt?.target ?? null,
    tokens: r.workload.maxTokens,
    repetitions: r.workload.repetitions,
    cache: r.cache.state,
    ctx: c?.ctx ?? legacyContext(r),
    method: c?.method,
    tokenizer: c?.tokenizerSha256,
    batch: c?.batch,
    microbatch: c?.microbatch,
    kvK: c?.kvK,
    kvV: c?.kvV,
    offload: c?.offload,
    policy: c?.cache,
    parity: c?.parity,
  };
  if (mode !== 'cross-build') {
    fields['version'] = r.engine.version;
    fields['recipe digest'] = c?.recipeSha256;
    fields['executable'] = c?.executableSha256;
    fields['scripts'] = c?.scripts ?? r.engine.argv;
  }
  if (mode !== 'cross-machine') {
    fields['machine'] = c?.machineSha256 ?? [
      r.host.chip,
      r.host.cores,
      r.host.memBytes,
      r.host.wireLimitBytes,
      r.host.macos,
    ];
  }
  if (mode !== 'cross-budget') {
    fields['budget'] = budget;
    fields['engine cap'] = c?.capMib;
    fields['enforcement'] = c?.enforcedGb;
  }
  if (mode === 'cross-engine' || mode === 'cross-quant') {
    for (const key of mode === 'cross-engine' ? ENGINE_KEYS : MODEL_FILE_KEYS) delete fields[key];
    // The sizing pass fits the prompts to each engine and model file, so the digest of the sent
    // prompts differs. The nominal prompts and the token target have to be the same.
    fields['prompt'] = c?.promptSha256;
  }
  if (mode === 'cross-quant') {
    // A record does not name its model. These come from the metadata, whatever the quantisation:
    // a difference proves another model, equality does not prove the same one.
    const { arch, experts, estimate } = r.model;
    fields['architecture'] = arch;
    fields['experts'] = experts ? [experts.count, experts.usedPerToken] : null;
    fields['KV cache size'] = estimate?.kvBytes ?? null;
  }
  return fields;
}

/**
 * The part of `comparisonKey` that a failure document has too, so that it can be matched with a
 * record or another failure. `null` for a row without a structured configuration. The applied
 * cap and the cache state are left out: an engine that ended in the sizing pass had neither.
 * The requested ones stay, in `enforcement` and `policy`.
 */
export function failureKey(r: BenchRecord | BenchFailure, mode: Comparison = 'strict') {
  const c = r.configuration;
  if (!c) return null;
  const fields = comparisonKey(
    {
      ...r,
      workload: {
        name: c.workload,
        promptSha256: c.promptSha256,
        maxTokens: c.maxTokens,
        repetitions: c.repetitions,
      },
      results: {},
    } as unknown as BenchRecord,
    mode,
  );
  for (const key of ['unit', 'budget', 'cache']) delete fields[key];
  fields['target'] = c.promptTarget ?? null;
  return fields;
}

function legacyContext(r: BenchRecord) {
  let ctx = 32768;
  r.command.forEach((arg, i) => {
    if (arg === '--ctx') ctx = Number(r.command[i + 1]);
    if (arg.startsWith('--ctx=')) ctx = Number(arg.slice(6));
  });
  return ctx;
}
export function assertComparable(
  a: BenchRecord,
  b: BenchRecord,
  what: string,
  mode: Comparison = 'strict',
) {
  const left = comparisonKey(a, mode);
  const right = comparisonKey(b, mode);
  for (const key of Object.keys(left)) {
    if (JSON.stringify(left[key]) !== JSON.stringify(right[key]))
      throw new Error(what + ': the records differ in ' + key);
  }
  if (what === 'A/A' || what === 'canary') {
    for (const row of [a, b])
      if (
        !row.configuration?.executableSha256 ||
        !row.configuration.recipeSha256 ||
        row.engine.version === 'unknown'
      )
        throw new Error(what + ': known builds required');
    if (a.executionId && a.executionId === b.executionId)
      throw new Error(what + ': distinct executions required');
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * A/A calibration: the spread of two runs of the same recipe, model and workload, as the
 * difference of their medians in percent of their mean, against `boundPct`.
 */
export function aaCalibration(
  first: BenchRecord,
  second: BenchRecord,
  boundPct: number = VALIDITY_THRESHOLDS.aaBoundPct,
): AaCalibration {
  assertComparable(first, second, 'A/A');
  const a = first.results.median;
  const b = second.results.median;
  const mean = (a + b) / 2;
  const spreadPct = mean === 0 ? 0 : round2((Math.abs(a - b) / mean) * 100);
  return { spreadPct, boundPct };
}

/** Canary: the signed deviation in percent of a canary record from its reference row. */
export function canaryCheck(record: BenchRecord, reference: BenchRecord): CanaryCheck {
  assertComparable(record, reference, 'canary');
  const base = reference.results.median;
  if (base === 0) throw new Error('canary: the reference row has a median of 0');
  return {
    recipeId: record.engine.recipeId,
    deltaPct: round2(((record.results.median - base) / base) * 100),
  };
}

export type Calibration = {
  readonly aa?: AaCalibration;
  readonly canary?: CanaryCheck;
};

/** Reasons a calibration makes the session INVALID: A/A above its bound, canary off. */
export function calibrationReasons(
  calibration: Calibration,
  thresholds: ValidityThresholds = VALIDITY_THRESHOLDS,
): string[] {
  const reasons: string[] = [];
  const { aa, canary } = calibration;
  if (aa !== undefined && !(aa.spreadPct <= aa.boundPct)) {
    reasons.push(`A/A spread ${aa.spreadPct} % above ${aa.boundPct} %`);
  }
  if (canary !== undefined && !(Math.abs(canary.deltaPct) <= thresholds.canaryMaxDeltaPct)) {
    reasons.push(
      `canary ${canary.recipeId}: ${canary.deltaPct} % from its reference, ` +
        `limit ${thresholds.canaryMaxDeltaPct} %`,
    );
  }
  return reasons;
}

/** Puts the session's A/A and canary results into a report; a failed one makes it INVALID. */
export function withCalibration(
  report: ValidityReport,
  calibration: Calibration,
  thresholds: ValidityThresholds = VALIDITY_THRESHOLDS,
): ValidityReport {
  return withReasons(
    {
      ...report,
      ...(calibration.aa === undefined ? {} : { aa: { ...calibration.aa } }),
      ...(calibration.canary === undefined ? {} : { canary: { ...calibration.canary } }),
    },
    calibrationReasons(calibration, thresholds),
  );
}

/**
 * A validity phase that adds the session's calibration to every report of `base` (the
 * calibration run, P0-08, injects it as the runner's `validity` collaborator).
 */
export function calibratedValidityPhase(
  calibration: Calibration,
  base: ValidityPhase = validityPhase,
  thresholds: ValidityThresholds = VALIDITY_THRESHOLDS,
): ValidityPhase {
  return async (context) => {
    const outcome = await base(context);
    if (outcome.status !== 'done') return outcome;
    return { status: 'done', report: withCalibration(outcome.report, calibration, thresholds) };
  };
}
