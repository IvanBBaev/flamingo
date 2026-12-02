/**
 * Pure parsers for the system-wide memory probe. The package graph keeps host-probe off
 * @memfit/footprint, so these mirror footprint's parsers for the same tools.
 */
import type { MemorySample } from '@memfit/contracts';

const SIZE_UNITS: Record<string, number> = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 };

/** Used swap in bytes from `sysctl -n vm.swapusage`; `null` if absent. */
export function parseSwapUsed(text: string): number | null {
  const match = /used\s*=\s*(\d+(?:\.\d+)?)([BKMG])/.exec(text);
  if (match === null) return null;
  return Math.round(Number(match[1]) * (SIZE_UNITS[match[2] ?? 'B'] ?? 1));
}

/** `sysctl -n kern.memorystatus_vm_pressure_level`: 1 normal, 2 warn, 4 critical. */
export function parsePressureLevel(text: string): MemorySample['pressure'] | null {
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

/** Compressor size from `vm_stat`: "Pages occupied by compressor" × page size; `null` if absent. */
export function parseCompressedBytes(text: string): number | null {
  const pageSize = /page size of (\d+) bytes/.exec(text)?.[1];
  const occupied = /Pages occupied by compressor:\s*(\d+)/.exec(text)?.[1];
  if (pageSize === undefined || occupied === undefined) return null;
  return Number(occupied) * Number(pageSize);
}
