import {
  MEMORY_NOTES_MAX,
  type MemorySample,
  type MemorySeries,
  type PagingCounters,
} from '@memfit/contracts';

/** System-wide values read at one poll (unknown readings stay null). */
export type SystemTick = {
  /** Unix epoch milliseconds. */
  readonly wallMs: number;
  readonly swapUsedBytes: number | null;
  readonly compressedBytes: number | null;
  readonly pressure: MemorySample['pressure'];
  readonly modelResidentBytes: number | null;
  /** Purgeable memory of the whole system. */
  readonly purgeableBytes?: number | null;
};

/** The engine tree's footprint at one instant. */
export type FootprintPoint = { readonly wallMs: number; readonly footprintBytes: number };

/**
 * Joins footprint points with system ticks: each point takes the latest tick at or before it
 * (the first tick if none is earlier). Points without any tick are dropped. `tMs` is measured
 * from `runStartMs` and clamped at zero.
 */
export function joinSamples(
  points: readonly FootprintPoint[],
  ticks: readonly SystemTick[],
  runStartMs: number,
): MemorySample[] {
  const sortedTicks = [...ticks].sort((a, b) => a.wallMs - b.wallMs);
  const first = sortedTicks[0];
  if (first === undefined) return [];
  const samples: MemorySample[] = [];
  let index = 0;
  for (const point of [...points].sort((a, b) => a.wallMs - b.wallMs)) {
    while (
      index + 1 < sortedTicks.length &&
      (sortedTicks[index + 1]?.wallMs ?? 0) <= point.wallMs
    ) {
      index++;
    }
    const tick = sortedTicks[index] ?? first;
    samples.push({
      tMs: Math.max(0, point.wallMs - runStartMs),
      footprintBytes: point.footprintBytes,
      modelResidentBytes: tick.modelResidentBytes,
      swapUsedBytes: tick.swapUsedBytes,
      compressedBytes: tick.compressedBytes,
      pressure: tick.pressure,
      ...(tick.purgeableBytes == null ? {} : { systemPurgeableBytes: tick.purgeableBytes }),
    });
  }
  return samples;
}

/** CP6 peak: max over samples of footprint plus model-resident bytes (0 when unknown). */
export function peakCp6Bytes(samples: readonly MemorySample[]): number {
  let peak = 0;
  for (const sample of samples) {
    peak = Math.max(peak, sample.footprintBytes + (sample.modelResidentBytes ?? 0));
  }
  return peak;
}

/** Highest sampled footprint, without the model's resident pages; `null` without a sample. */
export function sampledPeakBytes(samples: readonly MemorySample[]): number | null {
  let peak: number | null = null;
  for (const { footprintBytes } of samples) peak = Math.max(peak ?? 0, footprintBytes);
  return peak;
}

/**
 * Sum of the last lifetime peak each process reported. `peaks` has every process the recorder
 * measured, with `null` for one that never reported a peak: the sum would be too low without
 * it, so the result is `null` then, and when no process was measured.
 */
export function kernelPeakBytes(peaks: ReadonlyMap<number, number | null>): number | null {
  if (peaks.size === 0) return null;
  let sum = 0;
  for (const peak of peaks.values()) {
    if (peak === null) return null;
    sum += peak;
  }
  return sum;
}

/**
 * What the system paged between the first and the last of `readings` (counters since boot, in
 * time order). The counters only grow, so a reading that failed in between loses nothing.
 * `null` with fewer than two readings, and `'backwards'` when a counter fell: then the
 * readings do not belong together and no difference between them can be trusted.
 */
export function pagingDelta(
  readings: readonly PagingCounters[],
): PagingCounters | 'backwards' | null {
  const first = readings[0];
  const last = readings.at(-1);
  if (first === undefined || last === undefined || readings.length < 2) return null;
  let previous = first;
  for (const next of readings) {
    if (
      next.pageIns < previous.pageIns ||
      next.pageOuts < previous.pageOuts ||
      next.swapIns < previous.swapIns ||
      next.swapOuts < previous.swapOuts
    )
      return 'backwards';
    previous = next;
  }
  return {
    pageIns: last.pageIns - first.pageIns,
    pageOuts: last.pageOuts - first.pageOuts,
    swapIns: last.swapIns - first.swapIns,
    swapOuts: last.swapOuts - first.swapOuts,
  };
}

/**
 * Largest sum over `pids` in one reading. A reading without one of them is left out, because
 * its sum would be too low; `null` when no reading is left.
 */
export function treePurgeableBytes(
  readings: readonly ReadonlyMap<number, number>[],
  pids: readonly number[],
): number | null {
  let largest: number | null = null;
  for (const reading of readings) {
    if (!pids.every((pid) => reading.has(pid))) continue;
    const sum = pids.reduce((total, pid) => total + (reading.get(pid) ?? 0), 0);
    largest = Math.max(largest ?? 0, sum);
  }
  return largest;
}

/** The first `MEMORY_NOTES_MAX` different notes. */
export function limitNotes(notes: Iterable<string>): string[] {
  return [...new Set(notes)].slice(0, MEMORY_NOTES_MAX);
}

/**
 * How often the model's residency was really read. `joinSamples` repeats the latest reading in
 * every later sample, so the rate of the samples says nothing about it. `null` without a reading.
 */
export function residencyRate(
  ticks: readonly SystemTick[],
  runStartMs: number,
  runEndMs: number,
): { readonly residentHz: number; readonly residentMaxGapMs: number } | null {
  const readings = ticks
    .filter((tick) => tick.modelResidentBytes !== null)
    .map((tick) => ({ tMs: tick.wallMs - runStartMs }))
    .sort((a, b) => a.tMs - b.tMs);
  if (readings.length === 0) return null;
  let residentMaxGapMs = 0;
  let previous = 0;
  for (const { tMs } of [...readings, { tMs: runEndMs - runStartMs }]) {
    residentMaxGapMs = Math.max(residentMaxGapMs, tMs - previous);
    previous = tMs;
  }
  return { residentHz: achievedHz(readings), residentMaxGapMs };
}

/** Achieved rate: intervals per second between the first and the last sample (0 if < 2). */
export function achievedHz(samples: readonly Pick<MemorySample, 'tMs'>[]): number {
  const first = samples[0];
  const last = samples.at(-1);
  if (first === undefined || last === undefined || samples.length < 2) return 0;
  const spanMs = last.tMs - first.tMs;
  if (spanMs <= 0) return 0;
  return Math.round(((samples.length - 1) * 1000 * 100) / spanMs) / 100;
}

/** Builds a series from its samples, computing `hz` and the sampled peaks. */
export function buildSeries(
  source: MemorySeries['source'],
  residency: MemorySeries['residency'],
  samples: readonly MemorySample[],
): MemorySeries {
  const sampledPeak = sampledPeakBytes(samples);
  return {
    source,
    residency,
    hz: achievedHz(samples),
    samples: [...samples],
    peakCp6Bytes: peakCp6Bytes(samples),
    ...(sampledPeak === null ? {} : { sampledPeakBytes: sampledPeak }),
  };
}

/** BenchRecord labels a series implies (ADR 0002 §5, data-contracts §3.3). */
export type SeriesLabel = 'rss-proxy' | 'residency-unknown';

/**
 * Labels for a series: any footprint source other than `footprint` (the `top` fallback or the
 * RSS proxy) is `rss-proxy`; residency without `vmtouch` is `residency-unknown`.
 */
export function seriesLabels(series: Pick<MemorySeries, 'source' | 'residency'>): SeriesLabel[] {
  const labels: SeriesLabel[] = [];
  if (series.source !== 'footprint') labels.push('rss-proxy');
  if (series.residency !== 'vmtouch') labels.push('residency-unknown');
  return labels;
}
