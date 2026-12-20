import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import type { MemorySample, MemorySeries } from '@memfit/contracts';
import { parseFootprintJson, treeFootprint } from './parse/footprint-json.ts';
import { parsePsPairs, parsePsRss, processTree } from './parse/ps.ts';
import { parsePressureLevel, parseSwapUsage, parseVmStat, parseVmtouch } from './parse/system.ts';
import { parseTopMem } from './parse/top.ts';
import {
  runCommand,
  startFootprint,
  type RunCommand,
  type RunResult,
  type StartFootprint,
} from './run.ts';
import { buildSeries, joinSamples, type FootprintPoint, type SystemTick } from './series.ts';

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

/** Everything the sampler touches outside its own memory; tests inject fakes. */
export type SamplerTools = {
  readonly run: RunCommand;
  readonly startFootprint: StartFootprint;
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
  /** Stops sampling when aborted. */
  readonly signal?: AbortSignal;
  /** Stops sampling after this many milliseconds. */
  readonly durationMs?: number;
  /** Model file whose resident pages count towards CP6 (via `vmtouch`). */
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
 * - Model residency: `vmtouch <modelFile>`; without it or without a model file, `unknown`.
 * - Swap (`sysctl vm.swapusage`), compressor (`vm_stat`) and pressure
 *   (`sysctl kern.memorystatus_vm_pressure_level`) are polled every `intervalMs`.
 *
 * Never throws for a missing or failing tool; the series' `source` / `residency` say which
 * tools produced it, and `onWarning` gets the reason.
 */
export async function sampleFootprint(pid: number, options: SampleOptions): Promise<MemorySeries> {
  const tools: SamplerTools = { ...defaultTools, ...options.tools };
  const warn = options.onWarning ?? (() => undefined);
  const intervalMs = Math.max(1, options.intervalMs);
  const runStartMs = options.runStartMs ?? tools.now();
  const startedMs = tools.now();

  let pids = await readTree(tools, pid, warn);

  const footprintAvailable = await tools.canExecute(TOOL_PATHS.footprint);
  if (!footprintAvailable) warn(`${TOOL_PATHS.footprint} not found; falling back to top`);
  let recorder = footprintAvailable
    ? await tools.startFootprint(TOOL_PATHS.footprint, pids, intervalMs * FOOTPRINT_INTERVAL_FACTOR)
    : null;
  let pollSource: PollSource = 'top';

  const vmtouch = options.modelFile === undefined ? null : await findVmtouch(tools);
  if (options.modelFile !== undefined && vmtouch === null) {
    warn('vmtouch not found; model residency is unknown');
  }

  const state = new SystemState(warn);
  const ticks: SystemTick[] = [];
  const polled: FootprintPoint[] = [];
  let residencyOk = vmtouch !== null;

  const shouldStop = () =>
    options.signal?.aborted === true ||
    (options.durationMs !== undefined && tools.now() - startedMs >= options.durationMs) ||
    !tools.isAlive(pid);

  let treeChanges = 0;
  const segments: Promise<FootprintPoint[]>[] = [];
  const finishSegment = () => {
    if (!recorder) return;
    const members = pids;
    segments.push(
      recorder.stop().then((result) => {
        const parsed = result.status === 'ok' ? parseFootprintJson(result.stdout) : null;
        if (!parsed) {
          warn(`footprint produced no samples (${result.detail || 'unparsed output'})`);
          return [];
        }
        return parsed.map((tick) => ({
          wallMs: tick.wallMs,
          footprintBytes: treeFootprint(tick, members),
        }));
      }),
    );
    recorder = null;
  };
  try {
    for (;;) {
      const tickStart = tools.now();
      if (ticks.length > 0) {
        const current = await readTree(tools, pid, warn);
        if (current.length !== pids.length || current.some((member) => !pids.includes(member))) {
          treeChanges++;
          finishSegment();
          pids = current;
          if (footprintAvailable)
            recorder = await tools.startFootprint(
              TOOL_PATHS.footprint,
              pids,
              intervalMs * FOOTPRINT_INTERVAL_FACTOR,
            );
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
        residencyOk && vmtouch !== null && options.modelFile !== undefined
          ? tools.run(vmtouch, ['-m', VMTOUCH_MAX_FILE, options.modelFile])
          : Promise.resolve<RunResult | null>(null),
        recorder === null
          ? pollFootprint(tools, pids, currentSource)
          : Promise.resolve<PollPoint | null>(null),
      ]);
      const vm = parseVmStat(vmStat.stdout);
      let modelResidentBytes: number | null = null;
      if (resident !== null) {
        modelResidentBytes = parseVmtouch(resident.stdout, vm?.pageSize ?? state.pageSize);
        if (modelResidentBytes === null && ticks.length === 0) {
          warn(`vmtouch gave no residency (${resident.detail || 'unparsed output'})`);
          residencyOk = false;
        }
      }
      ticks.push(
        state.resolve(tickStart, {
          swap: parseSwapUsage(swap.stdout),
          pressure: parsePressureLevel(pressure.stdout),
          vm,
          modelResidentBytes: residencyOk ? modelResidentBytes : null,
        }),
      );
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
    for (const segment of await Promise.all(segments)) {
      for (const point of segment) polled.push(point);
    }
  }
  const residency = residencyOk ? 'vmtouch' : 'unknown';
  const systemTicks = residencyOk
    ? ticks
    : ticks.map((tick) => ({ ...tick, modelResidentBytes: null }));

  const series = buildSeries(
    footprintAvailable ? 'footprint' : pollSource,
    residency,
    joinSamples(polled, systemTicks, runStartMs),
  );
  return { ...series, treeChanges };
}

async function readTree(tools: SamplerTools, pid: number, warn: (m: string) => void) {
  const ps = await tools.run(TOOL_PATHS.ps, ['-A', '-o', 'pid=,ppid=']);
  const pairs = parsePsPairs(ps.stdout);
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

/** Carries the last good reading forward when a poll cannot be read. */
class SystemState {
  pageSize = 16_384;
  private swap: number | null = null;
  private compressed: number | null = null;
  private readonly warned = new Set<string>();
  private readonly warn: (message: string) => void;

  constructor(warn: (message: string) => void) {
    this.warn = warn;
  }

  resolve(
    wallMs: number,
    read: {
      swap: number | null;
      pressure: MemorySample['pressure'] | null;
      vm: { pageSize: number; compressedBytes: number } | null;
      modelResidentBytes: number | null;
    },
  ): SystemTick {
    if (read.vm !== null) this.pageSize = read.vm.pageSize;
    this.swap = read.swap ?? this.swap;
    this.compressed = read.vm?.compressedBytes ?? this.compressed;
    if (read.swap === null) this.once('swap', 'sysctl vm.swapusage unreadable; swap carried or 0');
    if (read.vm === null) this.once('vm', 'vm_stat unreadable; compressor carried or 0');
    if (read.pressure === null) {
      this.once('pressure', 'memory pressure unreadable; recorded as warn so the run is not clean');
    }
    return {
      wallMs,
      swapUsedBytes: this.swap ?? 0,
      compressedBytes: this.compressed ?? 0,
      pressure: read.pressure ?? 'warn',
      modelResidentBytes: read.modelResidentBytes,
    };
  }

  private once(key: string, message: string) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.warn(message);
  }
}
