import type { BenchRecord } from '@memfit/contracts';

/** `footprintBytes` of three samples of a row; `null` where the record cannot tell. */
export type FootprintPoints = {
  readonly readyBytes: number | null;
  readonly peakBytes: number | null;
  readonly endBytes: number | null;
};

/**
 * When the first launch of the row was ready, on the clock of the samples, and until when that
 * launch surely still ran. `null` when the record does not say: without a sample before
 * readiness the samples may count from readiness instead of from the launch, and the start
 * times of several launches are stored as one sum.
 */
function readiness(r: BenchRecord): { fromMs: number; untilMs: number } | null {
  if (r.memory.startupCovered !== true) return null;
  const first = r.timing.coldTrials?.[0];
  if (first) return { fromMs: first.engineStartMs, untilMs: first.engineStartMs + first.ttftMs };
  const cold = r.cache.state === 'cold' || r.configuration?.cache === 'cold';
  if (cold && r.workload.repetitions > 1) return null;
  return { fromMs: r.timing.engineStartMs, untilMs: Infinity };
}

/**
 * The footprint at the first sample once the engine was ready, at the sample of the CP6 peak,
 * and at the last sample. In a row of several cold launches, ready is that of the first launch.
 */
export function footprintPoints(r: BenchRecord): FootprintPoints {
  const { samples } = r.memory;
  const ready = readiness(r);
  const atReady = ready && samples.find((s) => s.tMs >= ready.fromMs && s.tMs <= ready.untilMs);
  const cp6 = (s: (typeof samples)[number]) => s.footprintBytes + (s.modelResidentBytes ?? 0);
  const first = samples[0];
  const atPeak = first && samples.reduce((a, b) => (cp6(b) > cp6(a) ? b : a), first);
  return {
    readyBytes: atReady?.footprintBytes ?? null,
    peakBytes: atPeak?.footprintBytes ?? null,
    endBytes: samples.at(-1)?.footprintBytes ?? null,
  };
}
