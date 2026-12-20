import { constants } from 'node:fs';
import { access, statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { HOST_REPORT_SCHEMA_ID, hostReportSchema, type HostReport } from '@memfit/contracts';
import {
  defaultWireLimitBytes,
  macClass,
  parseIoregGpu,
  parsePmsetBatt,
  parsePmsetTherm,
  parseSwapUsed,
  parseSwVers,
  parseSysctlValues,
  sysctlInt,
} from './parse.ts';
import { runCommand, type RunCommand } from './run.ts';

export type { RunCommand, RunResult } from './run.ts';

const SYSCTL_NAMES = [
  'hw.memsize',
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
  /** Receives one line per value that could not be read and was defaulted. */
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
 * HostReport v0 (data-contracts §3.5): chip, cores, RAM, wire limit, swap, macOS, power,
 * thermal, free disk, `macClass` and the measurement tools. `engines` stays empty here; the
 * engine scan belongs to W1-03. Never throws for a missing tool: each unreadable value gets a
 * documented default and a warning.
 */
export async function probeHost(options: ProbeHostOptions = {}): Promise<HostReport> {
  const tools: HostTools = { ...defaultHostTools, ...options.tools };
  const warn = options.onWarning ?? (() => undefined);
  const modelsDir = options.modelsDir ?? join(tools.home, '.memfit', 'models');

  const [sysctl, swVers, batt, therm, ioreg, footprint, vmtouch, llamaServer, diskFree] =
    await Promise.all([
      tools.run('/usr/sbin/sysctl', SYSCTL_NAMES),
      tools.run('/usr/bin/sw_vers', []),
      tools.run('/usr/bin/pmset', ['-g', 'batt']),
      tools.run('/usr/bin/pmset', ['-g', 'therm']),
      tools.run('/usr/sbin/ioreg', ['-rc', 'AGXAccelerator', '-d', '1']),
      tools.canExecute('/usr/bin/footprint'),
      findTool(tools, 'vmtouch'),
      findTool(tools, 'llama-server'),
      freeDisk(tools, modelsDir),
    ]);

  const values = parseSysctlValues(sysctl.stdout);
  const read = <T>(value: T | null, fallback: T, what: string): T => {
    if (value !== null) return value;
    warn(`${what} unreadable; using ${JSON.stringify(fallback)}`);
    return fallback;
  };

  const chip = read(values.get('machdep.cpu.brand_string') ?? null, 'unknown', 'chip');
  const memBytes = read(sysctlInt(values, 'hw.memsize'), 0, 'hw.memsize');
  const wiredMb = sysctlInt(values, 'iogpu.wired_limit_mb');
  if (wiredMb === null || wiredMb === 0) {
    warn('iogpu.wired_limit_mb unset; wire limit is the estimated default');
  }
  const gpu = parseIoregGpu(ioreg.stdout);

  return hostReportSchema.parse({
    schema: HOST_REPORT_SCHEMA_ID,
    chip,
    cores: {
      perf: read(sysctlInt(values, 'hw.perflevel0.physicalcpu'), 0, 'performance cores'),
      eff: read(sysctlInt(values, 'hw.perflevel1.physicalcpu'), 0, 'efficiency cores'),
      gpu: gpu.gpuCores,
    },
    memBytes,
    wireLimitBytes:
      wiredMb !== null && wiredMb > 0 ? wiredMb * 1024 ** 2 : defaultWireLimitBytes(memBytes),
    swapUsedBytes: read(parseSwapUsed(values.get('vm.swapusage') ?? ''), 0, 'swap'),
    macos: read(parseSwVers(swVers.stdout), 'unknown', 'macOS version'),
    // Fail safe: an unreadable power source counts as battery, which pre-flight rejects.
    power: read(parsePmsetBatt(batt.stdout), 'battery', 'power source'),
    thermal: parsePmsetTherm(therm.stdout),
    diskFreeBytes: read(diskFree, 0, `free disk at ${modelsDir}`),
    macClass: macClass(chip, memBytes),
    engines: [],
    tools: { footprint, vmtouch, llamaServer },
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

/** Lightweight in-run probe without the full hardware and tool inventory. */
export async function probeThermal(run: RunCommand = runCommand): Promise<string> {
  const result = await run('/usr/bin/pmset', ['-g', 'therm']);
  return result.status === 'ok' ? parsePmsetTherm(result.stdout) : 'unknown';
}
