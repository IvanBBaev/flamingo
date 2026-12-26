import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import type { MemorySeries } from '@memfit/contracts';
import { parseFootprintJson, treeFootprint } from './parse/footprint-json.ts';
import { parsePsPairs, parsePsRss, processTree } from './parse/ps.ts';
import {
  parsePressureLevel,
  parseSwapUsage,
  parseVmStat,
  parseVmtouch,
  type VmStat,
} from './parse/system.ts';
import { parseTopMem, parseTopPurgeable } from './parse/top.ts';
import {
  runCommand,
  startFootprint,
  startTop,
  type RunCommand,
  type RunResult,
  type StartFootprint,
  type StartTop,
} from './run.ts';
import {
  buildSeries,
  joinSamples,
  kernelPeakBytes,
  limitNotes,
  pagingDelta,
  residencyRate,
  treePurgeableBytes,
  type FootprintPoint,
  type SystemTick,
} from './series.ts';

/** vmtouch skips files above its `-m` limit; raise it far above any model file. */
const VMTOUCH_MAX_FILE = '1024G';

/** Absolute paths of the Apple tools (ADR 0002 §5); `vmtouch` comes from Homebrew. */
export const TOOL_PATHS = {
  footprint: '/usr/bin/footprint',
  top: '/usr/bin/top',
  ps: '/bin/ps',
  sysctl: '/usr/sbin/sysctl',
  vmStat: '/usr/bin/vm_stat',
  vmtouch: ['/opt/homebrew/bin/vmtouch', '/usr/local/bin/vmtouch'],
} as const;

/**
 * `footprint --sample <s>` sleeps the full interval after each snapshot, and a snapshot of a
 * small tree takes a few ms, so a nominal 0.1 s gives about 9.7 Hz on an M5. Asking for 95% of
 * the interval keeps the achieved rate at or above the requested one.
 */
export const FOOTPRINT_INTERVAL_FACTOR = 0.95;

/** Shortest time between two readings of the tree's purgeable memory. */
export const PURGEABLE_INTERVAL_MS = 1000;

/** Everything the sampler touches outside its own memory; tests inject fakes. */
export type SamplerTools = {
  readonly run: RunCommand;
  readonly startFootprint: StartFootprint;
  readonly startTop: StartTop;
  /** True when `path` exists and is executable. */
  readonly canExecute: (path: string) => Promise<boolean>;
  /** True while `pid` exists. */
  readonly isAlive: (pid: number) => boolean;
  /** Unix epoch milliseconds. */
  readonly now: () => number;
  /** Waits `ms`, returning early when `signal` aborts. */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export type SampleOptions = {
  /** Sampling interval in milliseconds (100 or less for the ≥ 10 Hz the CP6 metric needs). */
  readonly intervalMs: number;
  readonly minimumWiredBytes?: number;
  /** Stops sampling when aborted. */
  readonly signal?: AbortSignal;
  /** Stops sampling after this many milliseconds. */
  readonly durationMs?: number;
  /** Model file or directory whose resident pages count towards CP6 (via `vmtouch`). */
  readonly modelFile?: string;
  /** Epoch milliseconds that `tMs` counts from; defaults to the call time. */
  readonly runStartMs?: number;
  /** Receives one line per degraded measurement (missing tool, unreadable output). */
  readonly onWarning?: (message: string) => void;
  /** Overrides for the real tools (tests). */
  readonly tools?: Partial<SamplerTools>;
};

export const defaultTools: SamplerTools = {
  run: runCommand,
  startFootprint,
  startTop,
  canExecute: async (path) => {
    try {
      await access(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  isAlive: (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  },
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted === true) return resolve();
      const timer = setTimeout(done, ms);
      signal?.addEventListener('abort', done, { once: true });
      function done() {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      }
    }),
};

/** Fallback chain for the footprint column when `footprint` itself is missing. */
type PollSource = 'top' | 'rss-proxy';

/**
 * Samples the CP6 metric for the process tree rooted at `pid` until `signal` aborts,
 * `durationMs` elapses or the root process exits (ADR 0002).
 *
 * - Footprint: `footprint --sample` over the tree from `ps`; without it `top -stats mem`
 *   (source `top`), then `ps` RSS (source `rss-proxy`). Refresh the tree at each tick.
 * - Model residency: `vmtouch -f <modelFile>`, which follows links; without the tool or
 *   without a model file, `unknown`.
 * - Swap (`sysctl vm.swapusage`), compressor (`vm_stat`) and pressure
 *   (`sysctl kern.memorystatus_vm_pressure_level`) are polled every `intervalMs`. The same
 *   `vm_stat` output gives the paging counters, the free and the purgeable memory.
 * - Purgeable memory of the tree: one `top` next to the recorder, which samples on its own at
 *   most once a second. No poll waits for it.
 *
 * Never throws for a missing or failing tool; the series' `source` / `residency` say which
 * tools produced it, and `notes` and `onWarning` get the reason.
 */
export async function sampleFootprint(pid: number, options: SampleOptions): Promise<MemorySeries> {
  const tools: SamplerTools = { ...defaultTools, ...options.tools };
  const warnings: string[] = [];
  const warn = (message: string) => {
    warnings.push(message);
    options.onWarning?.(message);
  };
  const intervalMs = Math.max(1, options.intervalMs);
  const runStartMs = options.runStartMs ?? tools.now();
  const startedMs = tools.now();

  let treeFailures = 0;
  const treeWarning = (message: string) => {
    treeFailures++;
    if (treeFailures === 1) warn(message);
  };
  let pids = await readTree(tools, pid, treeWarning);

  const footprintAvailable = await tools.canExecute(TOOL_PATHS.footprint);
  if (!footprintAvailable) warn(`${TOOL_PATHS.footprint} not found; falling back to top`);
  let recorder = footprintAvailable
    ? await tools.startFootprint(TOOL_PATHS.footprint, pids, intervalMs * FOOTPRINT_INTERVAL_FACTOR)
    : null;
  let purgeableReader = await tools.startTop(TOOL_PATHS.top, pids, PURGEABLE_INTERVAL_MS);
  let pollSource: PollSource = 'top';

  const vmtouch = options.modelFile === undefined ? null : await findVmtouch(tools);
  if (options.modelFile !== undefined && vmtouch === null) {
    warn('vmtouch not found; model residency is unknown');
  }

  let ballastVerified = options.minimumWiredBytes === undefined ? null : true;
  let incomplete = 0;
  let maxGapMs = 0;
  let missingIntervals = 0;
  const ticks: SystemTick[] = [];
  const polled: FootprintPoint[] = [];
  const vmReadings: VmStat[] = [];
  let residencyOk = vmtouch !== null;

  const shouldStop = () =>
    options.signal?.aborted === true ||
    (options.durationMs !== undefined && tools.now() - startedMs >= options.durationMs) ||
    !tools.isAlive(pid);

  let treeChanges = 0;
  // Every process the recorder measured, with the last lifetime peak it reported. Such a peak
  // never falls, so the largest is the last one, in whatever order the segments end.
  const kernelPeaks = new Map<number, number | null>();
  const segments: Promise<FootprintPoint[]>[] = [];
  const finishSegment = () => {
    if (!recorder) return;
    const members = pids;
    segments.push(
      recorder.stop().then((result) => {
        const parsed = result.status === 'ok' ? parseFootprintJson(result.stdout) : null;
        if (!parsed?.length) {
          incomplete++;
          warn(`footprint produced no samples (${result.detail || 'unparsed output'})`);
          return [];
        }
        // Retain partial sums for diagnostics but exclude incomplete runs from CP6.
        incomplete += parsed.filter((tick) =>
          members.some((member) => !tick.byPid.has(member)),
        ).length;
        for (const { byPid, peakByPid } of parsed) {
          for (const member of members) {
            if (!byPid.has(member)) continue;
            const peak = peakByPid.get(member) ?? null;
            const known = kernelPeaks.get(member) ?? null;
            kernelPeaks.set(member, peak === null ? known : Math.max(peak, known ?? 0));
          }
        }
        return parsed.map((tick) => ({
          wallMs: tick.wallMs,
          footprintBytes: treeFootprint(tick, members),
        }));
      }),
    );
    recorder = null;
  };
  const purgeable: Promise<{ readonly bytes: number | null; readonly detail: string }>[] = [];
  const finishPurgeable = () => {
    const members = pids;
    purgeable.push(
      purgeableReader.stop().then(({ stdout, detail }) => ({
        bytes: treePurgeableBytes(parseTopPurgeable(stdout), members),
        detail,
      })),
    );
  };
  try {
    for (;;) {
      const tickStart = tools.now();
      if (ticks.length > 0) {
        const current = await readTree(tools, pid, treeWarning);
        if (current.length !== pids.length || current.some((member) => !pids.includes(member))) {
          treeChanges++;
          finishSegment();
          finishPurgeable();
          pids = current;
          if (footprintAvailable)
            recorder = await tools.startFootprint(
              TOOL_PATHS.footprint,
              pids,
              intervalMs * FOOTPRINT_INTERVAL_FACTOR,
            );
          purgeableReader = await tools.startTop(TOOL_PATHS.top, pids, PURGEABLE_INTERVAL_MS);
        }
      }
      const currentSource: PollSource = pollSource;
      const [swap, pressure, vmStat, resident, point]: [
        RunResult,
        RunResult,
        RunResult,
        RunResult | null,
        PollPoint | null,
      ] = await Promise.all([
        tools.run(TOOL_PATHS.sysctl, ['-n', 'vm.swapusage']),
        tools.run(TOOL_PATHS.sysctl, ['-n', 'kern.memorystatus_vm_pressure_level']),
        tools.run(TOOL_PATHS.vmStat, []),
        vmtouch !== null && options.modelFile !== undefined
          ? tools.run(vmtouch, ['-f', '-m', VMTOUCH_MAX_FILE, options.modelFile])
          : Promise.resolve<RunResult | null>(null),
        recorder === null
          ? pollFootprint(tools, pids, currentSource)
          : Promise.resolve<PollPoint | null>(null),
      ]);
      const vm = vmStat.status === 'ok' ? parseVmStat(vmStat.stdout) : null;
      if (vm !== null) vmReadings.push(vm);
      if (options.minimumWiredBytes !== undefined) {
        const wired = /Pages wired down:\s*(\d+)/.exec(vmStat.stdout);
        if (!vm || !wired || Number(wired[1]) * vm.pageSize < options.minimumWiredBytes)
          ballastVerified = false;
      }
      const modelResidentBytes =
        resident?.status === 'ok' && vm ? parseVmtouch(resident.stdout, vm.pageSize) : null;
      if (residencyOk && modelResidentBytes === null) {
        warn('vmtouch gave no residency; incomplete coverage');
        residencyOk = false;
      }
      const swapUsedBytes = swap.status === 'ok' ? parseSwapUsage(swap.stdout) : null;
      const level = pressure.status === 'ok' ? parsePressureLevel(pressure.stdout) : null;
      if (
        vm === null ||
        swapUsedBytes === null ||
        level === null ||
        (options.modelFile !== undefined && modelResidentBytes === null) ||
        point?.footprintBytes === null
      ) {
        if (incomplete++ === 0) warn('incomplete memory sample; unavailable values are unknown');
      }
      ticks.push({
        wallMs: tickStart,
        swapUsedBytes,
        compressedBytes: vm?.compressedBytes ?? null,
        pressure: level,
        modelResidentBytes,
        purgeableBytes: vm?.purgeableBytes ?? null,
      });
      if (point !== null) {
        pollSource = point.source;
        if (point.footprintBytes !== null) {
          polled.push({ wallMs: tickStart, footprintBytes: point.footprintBytes });
        }
      }
      if (shouldStop()) break;
      await tools.sleep(Math.max(0, intervalMs - (tools.now() - tickStart)), options.signal);
    }
  } finally {
    finishSegment();
    finishPurgeable();
    for (const segment of await Promise.all(segments)) {
      for (const point of segment) polled.push(point);
    }
  }
  const purgeableReadings = await Promise.all(purgeable);
  const treePurgeable = purgeableReadings.reduce<number | null>(
    (max, { bytes }) => (bytes === null ? max : Math.max(max ?? 0, bytes)),
    null,
  );
  if (treePurgeable === null) {
    const detail = purgeableReadings.find((reading) => reading.detail !== '')?.detail;
    warn(`top gave no purgeable memory of the process tree (${detail ?? 'no complete reading'})`);
  }
  const paging = pagingDelta(vmReadings.flatMap(({ counters }) => counters ?? []));
  if (paging === 'backwards') warn('a vm_stat counter went backwards; paging is unknown');
  const free = vmReadings.flatMap(({ freeBytes }) => freeBytes ?? []);
  const minFree = free.reduce<number | null>((min, b) => Math.min(min ?? b, b), null);
  const residency = residencyOk ? 'vmtouch' : 'unknown';
  const series = buildSeries(
    footprintAvailable ? 'footprint' : pollSource,
    residency,
    joinSamples(polled, ticks, runStartMs),
  );
  const lastTickMs = ticks.at(-1)?.wallMs ?? runStartMs;
  let previous = 0;
  for (const sample of series.samples) {
    const gap = sample.tMs - previous;
    maxGapMs = Math.max(maxGapMs, gap);
    missingIntervals += Math.max(0, Math.round(gap / intervalMs) - 1);
    previous = sample.tMs;
  }
  maxGapMs = Math.max(maxGapMs, lastTickMs - runStartMs - previous);
  const runEndMs = Math.max(lastTickMs, runStartMs + (series.samples.at(-1)?.tMs ?? 0));
  const missingSamples = Math.max(
    incomplete,
    treeFailures,
    missingIntervals,
    ticks.length - series.samples.length,
  );
  const kernelPeak = kernelPeakBytes(kernelPeaks);
  const notes = limitNotes(warnings);
  return {
    ...series,
    ...(kernelPeak === null ? {} : { kernelPeakBytes: kernelPeak }),
    ...(paging === null || paging === 'backwards' ? {} : { paging }),
    ...(minFree === null ? {} : { minFreeBytes: minFree }),
    ...(treePurgeable === null ? {} : { treePurgeablePeakBytes: treePurgeable }),
    ...(notes.length === 0 ? {} : { notes }),
    treeChanges,
    quality: {
      requestedHz: 1000 / intervalMs,
      maxGapMs,
      missingSamples,
      polls: ticks.length,
      residentPolls: ticks.filter((t) => t.modelResidentBytes !== null).length,
      ...residencyRate(ticks, runStartMs, runEndMs),
      ballastVerified,
    },
  };
}

async function readTree(tools: SamplerTools, pid: number, warn: (m: string) => void) {
  const ps = await tools.run(TOOL_PATHS.ps, ['-A', '-o', 'pid=,ppid=']);
  const pairs = ps.status === 'ok' ? parsePsPairs(ps.stdout) : [];
  if (pairs.length === 0) warn(`ps gave no process list (${ps.detail}); sampling PID ${pid} only`);
  return processTree(pid, pairs);
}

async function findVmtouch(tools: SamplerTools): Promise<string | null> {
  for (const path of TOOL_PATHS.vmtouch) if (await tools.canExecute(path)) return path;
  // Not in a Homebrew prefix: try PATH (execFile resolves bare names without a shell).
  const probe = await tools.run('vmtouch', ['-h']);
  return probe.status === 'missing' ? null : 'vmtouch';
}

type PollPoint = { readonly source: PollSource; readonly footprintBytes: number | null };

/** One footprint reading for the fallback chain; switches `top` → `rss-proxy` when needed. */
async function pollFootprint(
  tools: SamplerTools,
  pids: readonly number[],
  source: PollSource,
): Promise<PollPoint> {
  if (source === 'top') {
    const top = await tools.run(TOOL_PATHS.top, [
      '-l',
      '1',
      '-stats',
      'pid,mem',
      ...pids.flatMap((p) => ['-pid', String(p)]),
    ]);
    const mem = parseTopMem(top.stdout);
    if (mem.size > 0) return { source: 'top', footprintBytes: sumOf(mem, pids) };
    if (top.status === 'missing') {
      // fall through to the RSS proxy for this and every later tick
    } else {
      return { source: 'top', footprintBytes: null };
    }
  }
  const ps = await tools.run(TOOL_PATHS.ps, ['-o', 'pid=,rss=', '-p', pids.join(',')]);
  const rss = parsePsRss(ps.stdout);
  return { source: 'rss-proxy', footprintBytes: rss.size > 0 ? sumOf(rss, pids) : null };
}

function sumOf(values: ReadonlyMap<number, number>, pids: readonly number[]): number {
  let sum = 0;
  for (const pid of pids) sum += values.get(pid) ?? 0;
  return sum;
}
