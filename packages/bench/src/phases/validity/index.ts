import type { BenchRecord, MemorySeries, ValidityReport } from '@memfit/contracts';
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
  /** The only thermal state a valid run may start in. */
  readonly thermal: string;
  /** Minimum free RAM at the start of a workload. */
  readonly minFreeBytes: number;
  /** Swap in use at the start; 0 means a run must start from a machine that has not swapped. */
  readonly maxSwapStartBytes: number;
  /** Background load: 1-minute load average per CPU core (performance + efficiency). */
  readonly maxLoadPerCore: number;
  /** Largest allowed swap change during a run, against the swap at its start. */
  readonly maxSwapDeltaBytes: number;
  /** The only memory pressure level allowed during a run. */
  readonly inRunPressure: string;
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
 * - `minFreeBytes`, `maxSwapStartBytes`, `maxLoadPerCore`, `aaBoundPct`, `canaryMaxDeltaPct`:
 *   not stated in ADR 0002; conservative values chosen by P0-05 until the X1 calibration
 *   (P0-08) measures better ones. `freeBytes` is the kernel's free page count (`os.freemem`),
 *   which excludes the file cache, so it reads low on macOS.
 */
export const VALIDITY_THRESHOLDS: ValidityThresholds = Object.freeze({
  requireAcPower: true,
  thermal: 'nominal',
  minFreeBytes: 2 * GIB,
  maxSwapStartBytes: 0,
  maxLoadPerCore: 0.25,
  maxSwapDeltaBytes: 0,
  inRunPressure: 'normal',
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
 * AC power, thermal state, free RAM, swap at start and background load.
 */
export function checkPreflight(
  context: ValidityContext,
  thresholds: ValidityThresholds = VALIDITY_THRESHOLDS,
): ValidityReport {
  const { host, freeBytes, loadAvg1 } = context;
  const reasons: string[] = [];
  const acPower = host.power === 'ac';
  if (thresholds.requireAcPower && !acPower) reasons.push('on battery');
  if (host.thermal !== thresholds.thermal) reasons.push(`thermal: ${host.thermal}`);
  if (freeBytes < thresholds.minFreeBytes) {
    reasons.push(
      `free RAM ${formatMib(freeBytes)} MiB below ${formatMib(thresholds.minFreeBytes)} MiB`,
    );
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
      thermal: host.thermal,
      freeBytes: Math.max(0, Math.round(freeBytes)),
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
 * The in-run rule (ADR 0002 §2): reasons why a sampled run is INVALID, empty when it is clean.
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
  return reasons;
}

/** Adds reasons to a report; any reason makes it INVALID. Keeps preflight, A/A and canary. */
export function withReasons(report: ValidityReport, reasons: readonly string[]): ValidityReport {
  const all = [...report.reasons, ...reasons];
  return { ...report, status: all.length === 0 ? 'valid' : 'INVALID', reasons: all };
}

export type AaCalibration = NonNullable<ValidityReport['aa']>;
export type CanaryCheck = NonNullable<ValidityReport['canary']>;

/** What two records must share to be compared (same recipe, engine, model and workload). */
export function assertComparable(a: BenchRecord, b: BenchRecord, what: string): void {
  const keys: [string, unknown, unknown][] = [
    ['recipe', a.engine.recipeId, b.engine.recipeId],
    ['model', a.model.sha256, b.model.sha256],
    ['workload', a.workload.name, b.workload.name],
    ['unit', a.results.unit, b.results.unit],
  ];
  for (const [name, left, right] of keys) {
    if (left !== right) {
      throw new Error(
        `${what}: the records differ in ${name} (${String(left)} vs ${String(right)})`,
      );
    }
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
