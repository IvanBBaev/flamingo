// @memfit/footprint — the CP6 memory sampler (ADR 0002, data-contracts §3.1).
export {
  defaultTools,
  FOOTPRINT_INTERVAL_FACTOR,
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
  peakCp6Bytes,
  residencyRate,
  sampledPeakBytes,
  seriesLabels,
  type FootprintPoint,
  type SeriesLabel,
  type SystemTick,
} from './series.ts';
export { parseFootprintJson, treeFootprint, type FootprintTick } from './parse/footprint-json.ts';
export { parsePsPairs, parsePsRss, processTree } from './parse/ps.ts';
export { parseTopMem } from './parse/top.ts';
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
  type FootprintRecorder,
  type RunCommand,
  type RunResult,
  type StartFootprint,
} from './run.ts';
