import { memorySampleSchema, type MemorySample } from '@memfit/contracts';
import { runCommand, type RunCommand } from '../hardware/run.ts';
import { parseCompressedBytes, parsePressureLevel, parseSwapUsed } from './parse.ts';

export {
  OTHER_ENGINE_MIN_BYTES,
  OTHER_ENGINE_PROGRAMS,
  type OtherEngine,
} from './other-engines.ts';

export type ProbeMemoryOptions = {
  /** Receives one line per value that could not be read and was defaulted. */
  readonly onWarning?: (message: string) => void;
  readonly tools?: { readonly run?: RunCommand };
};

/**
 * One system-wide memory sample in the MemorySample shape (data-contracts §3.1): swap used,
 * compressor size and pressure. No engine tree is sampled here, so `footprintBytes` is 0,
 * `modelResidentBytes` is null and `tMs` is 0. Never throws for a missing tool: unreadable
 * swap and compressor read 0, unreadable pressure reads `warn` (fail safe).
 */
export async function probeMemory(options: ProbeMemoryOptions = {}): Promise<MemorySample> {
  const run = options.tools?.run ?? runCommand;
  const warn = options.onWarning ?? (() => undefined);
  const [swap, pressure, vmStat] = await Promise.all([
    run('/usr/sbin/sysctl', ['-n', 'vm.swapusage']),
    run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']),
    run('/usr/bin/vm_stat', []),
  ]);
  const swapUsedBytes = parseSwapUsed(swap.stdout);
  const compressedBytes = parseCompressedBytes(vmStat.stdout);
  const level = parsePressureLevel(pressure.stdout);
  if (swapUsedBytes === null) warn('sysctl vm.swapusage unreadable; swap reads 0');
  if (compressedBytes === null) warn('vm_stat unreadable; compressor reads 0');
  if (level === null) warn('memory pressure unreadable; recorded as warn');
  return memorySampleSchema.parse({
    tMs: 0,
    footprintBytes: 0,
    modelResidentBytes: null,
    swapUsedBytes: swapUsedBytes ?? 0,
    compressedBytes: compressedBytes ?? 0,
    pressure: level ?? 'warn',
  });
}
