// The Mac must stay awake while it measures (P0-60): a helper prevents idle sleep, and two
// clocks tell when it slept anyway (a closed lid, a low battery).
import { spawn } from 'node:child_process';
import { runCommand, TOOL_PATHS, type RunCommand } from '@memfit/footprint';

/** Keeps the Mac awake until the returned function is called. */
export type KeepAwake = (warn: (message: string) => void) => () => void;

export type CaffeinateOptions = {
  /** Gives the helper its own process group, out of reach of a Ctrl-C in the terminal. */
  readonly detached?: boolean;
  readonly tool?: string;
  readonly platform?: NodeJS.Platform;
};

/** Starts `caffeinate -i`, which also ends when this process does; returns what stops it. */
export function startCaffeinate(
  warn: (message: string) => void,
  options: CaffeinateOptions = {},
): () => void {
  if ((options.platform ?? process.platform) !== 'darwin') return () => undefined;
  const child = spawn(options.tool ?? '/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], {
    detached: options.detached ?? false,
    stdio: 'ignore',
  });
  child.on('error', (error) => warn(`caffeinate: ${error.message}`));
  return () => {
    child.kill();
  };
}

export const preventSleep: KeepAwake = (warn) => startCaffeinate(warn);

/** Two clocks read together. `awakeMs` stands still while the system sleeps; null: unreadable. */
export type ClockPair = { readonly wallMs: number; readonly awakeMs: number | null };
export type ReadClocks = () => Promise<ClockPair>;

/** How far the wall clock may run ahead of the other one before the system counts as asleep. */
export const SLEEP_TOLERANCE_MS = 5_000;

/** The validity reason of a run that the system slept in; undefined when it stayed awake. */
export function sleepReason(start: ClockPair, end: ClockPair): string | undefined {
  if (start.awakeMs === null || end.awakeMs === null) return undefined;
  const ahead = end.wallMs - start.wallMs - (end.awakeMs - start.awakeMs);
  return ahead > SLEEP_TOLERANCE_MS ? 'system slept during the run' : undefined;
}

/**
 * Awake time from `sysctl` output: `kern.monotonicclock_usecs` prints the monotonic time and the
 * mach absolute time, whose ticks (`hw.tbfrequency` per second) stop during sleep.
 */
export function parseAwakeMs(stdout: string): number | null {
  const [ticks, frequency] = (/^\d+\s+(\d+)\s+(\d+)\s*$/.exec(stdout) ?? []).slice(1).map(Number);
  return ticks === undefined || !frequency ? null : (ticks / frequency) * 1000;
}

/** The clocks of this machine. On macOS Node's own monotonic clock keeps running in sleep. */
export function clockReader(run: RunCommand = runCommand): ReadClocks {
  return async () => {
    if (process.platform !== 'darwin') return { wallMs: Date.now(), awakeMs: performance.now() };
    const names = ['kern.monotonicclock_usecs', 'hw.tbfrequency'];
    const before = Date.now();
    const result = await run(TOOL_PATHS.sysctl, ['-n', ...names]);
    const awakeMs = result.status === 'ok' ? parseAwakeMs(result.stdout) : null;
    // The middle of the call: a slow `sysctl` on a busy host must not look like sleep.
    return { wallMs: (before + Date.now()) / 2, awakeMs };
  };
}
