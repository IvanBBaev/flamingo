import type { MemorySample } from '@memfit/contracts';

export type Pressure = MemorySample['pressure'];

const SIZE_UNITS: Record<string, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 };

/** Used swap in bytes from `sysctl vm.swapusage` (with or without `-n`); `null` if absent. */
export function parseSwapUsage(text: string): number | null {
  const match = /used\s*=\s*(\d+(?:\.\d+)?)([BKMG])/.exec(text);
  if (match === null) return null;
  return Math.round(Number(match[1]) * (SIZE_UNITS[match[2] ?? 'B'] ?? 1));
}

/**
 * Pressure level from `sysctl kern.memorystatus_vm_pressure_level` (with or without `-n`):
 * 1 normal, 2 warn, 4 critical — the kernel value `memory_pressure` itself reports.
 */
export function parsePressureLevel(text: string): Pressure | null {
  const match = /(?:^|kern\.memorystatus_vm_pressure_level:)\s*(\d+)\s*$/m.exec(text);
  switch (match?.[1]) {
    case '1':
      return 'normal';
    case '2':
      return 'warn';
    case '4':
      return 'critical';
    default:
      return null;
  }
}

export type VmStat = {
  readonly pageSize: number;
  /** Physical memory held by the compressor ("Pages occupied by compressor" × page size). */
  readonly compressedBytes: number;
};

/** Parses `vm_stat`; `null` when the page size or the compressor line is missing. */
export function parseVmStat(text: string): VmStat | null {
  const pageSize = /page size of (\d+) bytes/.exec(text);
  const occupied = /Pages occupied by compressor:\s*(\d+)/.exec(text);
  if (pageSize === null || occupied === null) return null;
  const size = Number(pageSize[1]);
  return { pageSize: size, compressedBytes: Number(occupied[1]) * size };
}

/**
 * Resident bytes of the file(s) from `vmtouch <file>` output. `null` when the line is missing or
 * reports no pages at all (`0/0`): vmtouch then skipped the file (above its `-m` limit, or not a
 * regular file), and 0 resident bytes would silently lower the CP6 peak.
 */
export function parseVmtouch(text: string, pageSize: number): number | null {
  const match = /Resident Pages:\s*(\d+)\/(\d+)/.exec(text);
  if (match === null || Number(match[2]) === 0) return null;
  return Number(match[1]) * pageSize;
}
