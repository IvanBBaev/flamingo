// @memfit/footprint — the CP6 memory sampler (ADR 0002, data-contracts §3.1).
export {
  defaultTools,
  FOOTPRINT_INTERVAL_FACTOR,
  PURGEABLE_INTERVAL_MS,
  sampleFootprint,
  TOOL_PATHS,
  type SampleOptions,
  type SamplerTools,
} from './sampler.ts';
export { mergeSeries, type LaunchSeries } from './merge.ts';
export {
  achievedHz,
  buildSeries,
  joinSamples,
  kernelPeakBytes,
  limitNotes,
  pagingDelta,
  peakCp6Bytes,
  residencyRate,
  sampledPeakBytes,
  seriesLabels,
  treePurgeableBytes,
  type FootprintPoint,
  type SeriesLabel,
  type SystemTick,
} from './series.ts';
export { parseFootprintJson, treeFootprint, type FootprintTick } from './parse/footprint-json.ts';
export { parsePsPairs, parsePsRss, processTree } from './parse/ps.ts';
export { parseTopMem, parseTopPurgeable } from './parse/top.ts';
export {
  parsePressureLevel,
  parseSwapUsage,
  parseVmStat,
  parseVmtouch,
  type Pressure,
  type VmStat,
} from './parse/system.ts';
export {
  runCommand,
  startFootprint,
  startTop,
  type FootprintRecorder,
  type RunCommand,
  type RunResult,
  type StartFootprint,
  type StartTop,
} from './run.ts';
