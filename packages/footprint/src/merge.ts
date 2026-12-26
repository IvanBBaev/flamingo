import type { MemorySeries } from '@memfit/contracts';

/** The memory series of one engine launch. */
export type LaunchSeries = {
  readonly series: MemorySeries;
  /** Start of this launch after the start of the first one. */
  readonly offsetMs: number;
};

/**
 * Joins the series of several launches of one workload into the series of the record. Every
 * field takes the weakest evidence of the launches: the lowest rate, the longest gap, unknown
 * residency if one launch has it, and no quality block if one launch has none.
 */
export function mergeSeries(launches: readonly LaunchSeries[]): MemorySeries {
  const first = launches[0]?.series;
  if (first === undefined) throw new Error('mergeSeries needs at least one launch');
  const memory: MemorySeries = { ...first, samples: [] };
  if (memory.quality) {
    const combined = { ...memory.quality };
    for (const { series } of launches.slice(1)) {
      const q = series.quality;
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
  memory.treeChanges = launches.reduce((n, { series }) => n + (series.treeChanges ?? 0), 0);
  memory.startupCovered = launches.every(({ series }) => series.startupCovered);
  for (const { series, offsetMs } of launches) {
    if (series.source === 'rss-proxy' || memory.source === 'footprint')
      memory.source = series.source;
    if (series.residency === 'unknown') memory.residency = 'unknown';
    memory.hz = Math.min(memory.hz, series.hz);
    memory.peakCp6Bytes = Math.max(memory.peakCp6Bytes, series.peakCp6Bytes);
    for (const sample of series.samples)
      memory.samples.push({ ...sample, tMs: sample.tMs + offsetMs });
  }
  return memory;
}
