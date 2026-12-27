import { runCommand, TOOL_PATHS, type RunCommand } from '@memfit/footprint';
import {
  formatMib,
  VALIDITY_THRESHOLDS,
  type ValidityThresholds,
} from '../phases/validity/index.ts';

/** A process as the dry run shows it: its program and its share of one core. */
export type BusyProcess = { readonly name: string; readonly cpuPct: number };

const SHOWN = 5;

/**
 * The program name alone. `ps -c` prints no path and no arguments; should a system print them
 * anyway, everything from the first argument or assignment on is dropped before the path is.
 */
function programName(command: string): string {
  const program = command.split(/\s+(?=[-/~]|\S*=)/)[0] ?? '';
  return (program.split('/').at(-1) ?? '').replace(/\p{C}/gu, '').trim();
}

/** The processes with the largest CPU share, for the terminal only; empty when `ps` fails. */
export async function busiestProcesses(run: RunCommand = runCommand): Promise<BusyProcess[]> {
  const result = await run(TOOL_PATHS.ps, ['-Acro', 'pcpu=,comm=']);
  if (result.status !== 'ok') return [];
  return result.stdout
    .split('\n')
    .flatMap((line) => {
      const [, cpu, command] = /^\s*(\d+(?:[.,]\d+)?)\s+(\S.*)$/.exec(line) ?? [];
      if (cpu === undefined || command === undefined) return [];
      return [{ name: programName(command), cpuPct: Number(cpu.replace(',', '.')) }];
    })
    .filter(({ name, cpuPct }) => cpuPct > 0 && name !== '' && name !== 'ps')
    .sort((a, b) => b.cpuPct - a.cpuPct)
    .slice(0, SHOWN);
}

/** True when the background load is one of the failing checks. */
export function loadFails(reasons: readonly string[]): boolean {
  return reasons.some((reason) => reason.startsWith('background load '));
}

export function formatBusiest(processes: readonly BusyProcess[]): string {
  if (processes.length === 0) return 'Busiest processes: unknown\n';
  return [
    'Busiest processes (CPU, 100 % is one core):',
    ...processes.map(({ name, cpuPct }) => `- ${name} ${cpuPct.toFixed(1)} %`),
    '',
  ].join('\n');
}

/** The thresholds that decide whether a run counts, one per line. */
export function formatThresholds(t: ValidityThresholds = VALIDITY_THRESHOLDS): string {
  const required = (value: boolean) => (value ? 'required' : 'not required');
  return [
    'Thresholds:',
    `- AC power: ${required(t.requireAcPower)}`,
    `- low power mode off: ${required(t.requireLowPowerModeOff)}`,
    `- thermal state: ${t.thermal}`,
    `- available RAM: at least ${formatMib(t.minFreeBytes)} MiB`,
    `- no other engine in memory: ${required(t.requireNoOtherEngines)}`,
    `- swap in use at start: at most ${formatMib(t.maxSwapStartBytes)} MiB`,
    `- background load: at most ${t.maxLoadPerCore} per core`,
    `- swap change during a run: at most ${formatMib(t.maxSwapDeltaBytes)} MiB`,
    `- memory pressure during a run: ${t.inRunPressure}`,
    `- A/A spread: at most ${t.aaBoundPct} %`,
    `- canary deviation: at most ${t.canaryMaxDeltaPct} %`,
    '',
  ].join('\n');
}
