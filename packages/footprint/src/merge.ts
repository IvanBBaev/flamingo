import type { MemorySeries, PagingCounters } from '@memfit/contracts';
import { limitNotes } from './series.ts';

/** The memory series of one engine launch. */
export type LaunchSeries = {
  readonly series: MemorySeries;
  /** Start of this launch after the start of the first one. */
  readonly offsetMs: number;
};

/**
 * Joins the series of several launches of one workload into the series of the record. Every
 * field takes the weakest evidence of the launches: the lowest rate, the longest gap, unknown
 * residency if one launch has it, and no quality block if one launch has none. A peak is the
 * largest of the launches, and absent if one launch has none. The paging counters are added and
 * the lowest free memory is kept, each absent if one launch has none. The notes of all are kept.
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
  const sampledPeak = largest(launches.map(({ series }) => series.sampledPeakBytes));
  if (sampledPeak === undefined) delete memory.sampledPeakBytes;
  else memory.sampledPeakBytes = sampledPeak;
  const kernelPeak = largest(launches.map(({ series }) => series.kernelPeakBytes));
  if (kernelPeak === undefined) delete memory.kernelPeakBytes;
  else memory.kernelPeakBytes = kernelPeak;
  const purgeable = largest(launches.map(({ series }) => series.treePurgeablePeakBytes));
  if (purgeable === undefined) delete memory.treePurgeablePeakBytes;
  else memory.treePurgeablePeakBytes = purgeable;
  const minFree = smallest(launches.map(({ series }) => series.minFreeBytes));
  if (minFree === undefined) delete memory.minFreeBytes;
  else memory.minFreeBytes = minFree;
  const paging = addPaging(launches.map(({ series }) => series.paging));
  if (paging === undefined) delete memory.paging;
  else memory.paging = paging;
  const notes = limitNotes(launches.flatMap(({ series }) => series.notes ?? []));
  if (notes.length > 0) memory.notes = notes;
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

/** The largest value, or `undefined` when one launch has none. */
function largest(values: readonly (number | undefined)[]): number | undefined {
  let max = 0;
  for (const value of values) {
    if (value === undefined) return undefined;
    max = Math.max(max, value);
  }
  return max;
}

/** The smallest value, or `undefined` when one launch has none. */
function smallest(values: readonly (number | undefined)[]): number | undefined {
  let min = Infinity;
  for (const value of values) {
    if (value === undefined) return undefined;
    min = Math.min(min, value);
  }
  return min;
}

/** The sum of the counters, or `undefined` when one launch has none. */
function addPaging(values: readonly (PagingCounters | undefined)[]): PagingCounters | undefined {
  const sum = { pageIns: 0, pageOuts: 0, swapIns: 0, swapOuts: 0 };
  for (const value of values) {
    if (value === undefined) return undefined;
    sum.pageIns += value.pageIns;
    sum.pageOuts += value.pageOuts;
    sum.swapIns += value.swapIns;
    sum.swapOuts += value.swapOuts;
  }
  return sum;
}
