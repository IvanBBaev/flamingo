import { constants } from 'node:fs';
import { access, statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { HOST_REPORT_SCHEMA_ID, hostReportSchema, type HostReport } from '@memfit/contracts';
import { readOtherEngines } from '../memory/other-engines.ts';
import { parseAvailableBytes } from '../memory/parse.ts';
import {
  defaultWireLimitBytes,
  macClass,
  parseIoregGpu,
  parsePmsetBatt,
  parseSwapUsed,
  parseSwVers,
  parseSysctlValues,
  sysctlInt,
} from './parse.ts';
import { runCommand, type RunCommand } from './run.ts';
import { readPmsetThermal, readSystemFacts } from './system-facts.ts';

export { THERMAL_STATES, type ThermalState } from './parse.ts';
export type { RunCommand, RunResult } from './run.ts';
export {
  createThermalProbe,
  probeThermal,
  THERMAL_INTERVAL_MS,
  type ThermalProbeOptions,
} from './system-facts.ts';

const SYSCTL_NAMES = [
  'hw.memsize',
  'hw.model',
  'machdep.cpu.brand_string',
  'hw.perflevel0.physicalcpu',
  'hw.perflevel1.physicalcpu',
  'iogpu.wired_limit_mb',
  'vm.swapusage',
] as const;

/** Everything `probeHost` touches outside its own memory; tests inject fakes. */
export type HostTools = {
  readonly run: RunCommand;
  /** True when `path` exists and is executable. */
  readonly canExecute: (path: string) => Promise<boolean>;
  /** Free bytes for an unprivileged user on the volume holding `path`; `null` if unreadable. */
  readonly freeBytes: (path: string) => Promise<number | null>;
  readonly home: string;
  /** The `PATH` searched for `vmtouch` and `llama-server`. */
  readonly path: string;
};

export type ProbeHostOptions = {
  /** Where models live; free disk is read on its volume. Default `~/.memfit/models`. */
  readonly modelsDir?: string;
  /** Receives each line of `HostReport.notes` as it is written. */
  readonly onWarning?: (message: string) => void;
  readonly tools?: Partial<HostTools>;
};

const defaultHostTools: HostTools = {
  run: runCommand,
  canExecute: async (path) => {
    try {
      await access(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  freeBytes: async (path) => {
    try {
      const stats = await statfs(path);
      return Number(stats.bavail) * Number(stats.bsize);
    } catch {
      return null;
    }
  },
  home: homedir(),
  path: process.env.PATH ?? '',
};

/** Homebrew prefixes searched before `PATH`, so a GUI-launched process still finds tools. */
const EXTRA_BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

/**
 * HostReport v0 (data-contracts §3.5): chip, Mac model, cores, RAM, wire limit, Metal's
 * working-set limit, available memory, other engines, swap, macOS, power, Low Power Mode,
 * thermal, free disk, `macClass` and the measurement tools. `engines` stays empty here; the engine scan belongs to W1-03. Never throws
 * for a missing tool: each unreadable value gets a documented default and a line in `notes`.
 */
export async function probeHost(options: ProbeHostOptions = {}): Promise<HostReport> {
  const tools: HostTools = { ...defaultHostTools, ...options.tools };
  const notes: string[] = [];
  const note = (line: string): void => {
    notes.push(line);
    options.onWarning?.(line);
  };
  const modelsDir = options.modelsDir ?? join(tools.home, '.memfit', 'models');

  const [
    sysctl,
    swVers,
    batt,
    facts,
    ioreg,
    vmStat,
    otherEngines,
    footprint,
    vmtouch,
    llamaServer,
    diskFree,
  ] = await Promise.all([
    tools.run('/usr/sbin/sysctl', SYSCTL_NAMES),
    tools.run('/usr/bin/sw_vers', []),
    tools.run('/usr/bin/pmset', ['-g', 'batt']),
    readSystemFacts(tools.run),
    tools.run('/usr/sbin/ioreg', ['-rc', 'AGXAccelerator', '-d', '1']),
    tools.run('/usr/bin/vm_stat', []),
    readOtherEngines(tools.run),
    tools.canExecute('/usr/bin/footprint'),
    findTool(tools, 'vmtouch'),
    findTool(tools, 'llama-server'),
    freeDisk(tools, modelsDir),
  ]);

  const values = parseSysctlValues(sysctl.stdout);
  const read = <T>(value: T | null, fallback: T, what: string): T => {
    if (value !== null) return value;
    note(`${what} unreadable; using ${JSON.stringify(fallback)}`);
    return fallback;
  };

  const chip = read(values.get('machdep.cpu.brand_string') ?? null, 'unknown', 'chip');
  const memBytes = read(sysctlInt(values, 'hw.memsize'), 0, 'hw.memsize');
  const wiredMb = sysctlInt(values, 'iogpu.wired_limit_mb');
  const wireLimitBytes =
    wiredMb !== null && wiredMb > 0 ? wiredMb * 1024 ** 2 : defaultWireLimitBytes(memBytes);
  if (wiredMb === null || wiredMb === 0) {
    const why = wiredMb === null ? 'unreadable' : 'unset';
    note(`iogpu.wired_limit_mb ${why}; using the estimated default ${wireLimitBytes} bytes`);
  }
  const gpu = parseIoregGpu(ioreg.stdout);
  let thermal: string | null = facts.thermal;
  if (thermal === null) {
    note('thermalState unreadable; using pmset -g therm');
    const fallback = await readPmsetThermal(tools.run);
    thermal = read(fallback === 'unknown' ? null : fallback, 'unknown', 'thermal state');
  }

  return hostReportSchema.parse({
    schema: HOST_REPORT_SCHEMA_ID,
    chip,
    model: read(values.get('hw.model') || null, null, 'hw.model'),
    cores: {
      perf: read(sysctlInt(values, 'hw.perflevel0.physicalcpu'), 0, 'performance cores'),
      eff: read(sysctlInt(values, 'hw.perflevel1.physicalcpu'), 0, 'efficiency cores'),
      gpu: read(gpu.gpuCores, null, 'GPU cores'),
    },
    memBytes,
    wireLimitBytes,
    gpuWorkingSetBytes: read(facts.gpuWorkingSetBytes, null, 'Metal working-set limit'),
    availableBytes: read(parseAvailableBytes(vmStat.stdout), null, 'available memory (vm_stat)'),
    // Fail safe: pre-flight rejects `null`.
    otherEngines: read(otherEngines, null, 'process list'),
    swapUsedBytes: read(parseSwapUsed(values.get('vm.swapusage') ?? ''), 0, 'swap'),
    macos: read(parseSwVers(swVers.stdout), 'unknown', 'macOS version'),
    // Fail safe: an unreadable power source counts as battery, which pre-flight rejects.
    power: read(parsePmsetBatt(batt.stdout), 'battery', 'power source'),
    // Fail safe too: pre-flight rejects `null`.
    lowPowerMode: read(facts.lowPowerMode, null, 'Low Power Mode'),
    thermal,
    diskFreeBytes: read(diskFree, 0, 'free disk of the models directory'),
    macClass: macClass(chip, memBytes),
    engines: [],
    tools: { footprint, vmtouch, llamaServer },
    // Last: every `read` above has added its line by now.
    notes,
  });
}

/** Absolute path of `name` in the Homebrew prefixes or on `PATH`, or `null`. No spawn. */
async function findTool(tools: HostTools, name: string): Promise<string | null> {
  const dirs = [...EXTRA_BIN_DIRS, ...tools.path.split(delimiter).filter((d) => d.startsWith('/'))];
  for (const dir of new Set(dirs)) {
    const candidate = join(dir, name);
    if (await tools.canExecute(candidate)) return candidate;
  }
  return null;
}

/** Free bytes on the volume of `dir`, read at its nearest existing ancestor. */
async function freeDisk(tools: HostTools, dir: string): Promise<number | null> {
  for (let current = dir; ; current = dirname(current)) {
    const free = await tools.freeBytes(current);
    if (free !== null) return free;
    if (dirname(current) === current) return null;
  }
}
