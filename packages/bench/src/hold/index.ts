// `memfit hold`: the `--enforced N` ballast (ADR 0002 §4) for a program memfit does not start.
// `bench` goes on without a cap when the ballast cannot be placed and says so in the record.
// Here there is no record, so anything less than a verified cap is a refusal.
import { setTimeout as delay } from 'node:timers/promises';
import type { HostReport } from '@memfit/contracts';
import { acquireBenchLock, pidIsAlive } from '../lock/index.ts';
import { parseMemorySnapshot } from '../phases/cache/ballast-size.ts';
import { placeBallast, type BallastTools, type PlacedBallast } from '../phases/cache/ballast.ts';
import { ballastRunDir } from '../phases/cache/sweep.ts';
import { defaultCollaborators, type BenchCollaborators } from '../runner/index.ts';
import { keepAwake } from './awake.ts';
import { mustForward, startCommand, type RunningCommand, type StartCommand } from './command.ts';
import { sampleHoldMemory, worsePressure, type HoldMemory, type HoldReport } from './report.ts';
import { holdBallastTools } from './tools.ts';

export { COMMAND_NOT_FOUND, COMMAND_NOT_STARTED } from './command.ts';
export type { RunningCommand, StartCommand } from './command.ts';
export type { HoldMemory, HoldReport } from './report.ts';

/** How often a held ballast is checked. */
export const HOLD_CHECK_MS = 5_000;
/** `vm_stat` readings that may fail in a row before the ballast counts as lost. */
export const HOLD_MAX_UNREADABLE = 3;
/** How long a command may take to end after SIGTERM once the cap is lost. */
export const HOLD_COMMAND_GRACE_MS = 5_000;

/** The cap cannot be held; nothing is left in place. */
export class HoldRefusedError extends Error {
  override readonly name = 'HoldRefusedError';
}

/** The ballast went away while it was held. */
export class HoldLostError extends Error {
  override readonly name = 'HoldLostError';
  /** ISO time of the last check that found the ballast in place. */
  readonly lastGoodAt: string;
  constructor(why: string, lastGoodAt: string) {
    super(
      `the ballast was lost: ${why}. It was last seen in place at ${lastGoodAt}; ` +
        'anything measured after that ran without the cap and does not count',
    );
    this.lastGoodAt = lastGoodAt;
  }
}

/** Everything a hold touches outside itself; each one is replaceable in tests. */
export type HoldCollaborators = Pick<
  BenchCollaborators,
  'probeHost' | 'freeMemory' | 'lockPath' | 'sweepBallast' | 'timestamp'
> & {
  readonly ballastTools: (warn: (message: string) => void) => BallastTools;
  readonly isAlive: (pid: number) => boolean;
  readonly checkMs: number;
  /** Keeps the Mac awake; returns the function that stops it. */
  readonly keepAwake: (warn: (message: string) => void) => () => void;
  readonly sampleMemory: () => Promise<HoldMemory>;
  readonly startCommand: StartCommand;
  /** True when a Ctrl-C reaches the command from the terminal, without this process. */
  readonly hasTerminal: () => boolean;
  readonly commandGraceMs: number;
};

/** A ballast in place, as reported to the caller. */
export type HeldCap = {
  readonly host: HostReport;
  readonly capBytes: number;
  readonly ballastBytes: number;
};

/** A program to run under the cap. */
export type HeldCommand = {
  /** The program and its arguments; at least the program. */
  readonly argv: readonly string[];
  /** Subscribes to every interrupt this process gets; returns the function that ends it. */
  readonly onInterrupt: Interrupts['onInterrupt'];
};

export type HoldOptions = {
  readonly enforcedGb: number;
  /** Wait for a busy bench lock instead of failing with `BenchLockBusyError`. */
  readonly wait?: boolean;
  /** Ends the hold; once a command runs, only the end of the command does. */
  readonly signal: AbortSignal;
  readonly command?: HeldCommand;
  /** Called once the ballast is in place and verified. */
  readonly onHeld: (held: HeldCap) => void;
  /** Called once the ballast is released, also after it was lost. */
  readonly onReleased?: (report: HoldReport) => void;
  readonly warn: (message: string) => void;
};

/**
 * `released`: held until the signal, or until the command ended with `status`.
 * `interrupted`: the signal came before the cap was in place, and no command was started.
 */
export type HoldOutcome =
  { readonly outcome: 'released'; readonly status?: number } | { readonly outcome: 'interrupted' };

export function defaultHoldCollaborators(): HoldCollaborators {
  const { probeHost, freeMemory, lockPath, sweepBallast, timestamp } = defaultCollaborators();
  return {
    probeHost,
    freeMemory,
    lockPath,
    sweepBallast,
    timestamp,
    ballastTools: holdBallastTools,
    isAlive: pidIsAlive,
    checkMs: HOLD_CHECK_MS,
    keepAwake: (warn) => keepAwake(warn),
    sampleMemory: () => sampleHoldMemory(),
    startCommand,
    hasTerminal: () => [process.stdin, process.stdout, process.stderr].some((s) => s.isTTY),
    commandGraceMs: HOLD_COMMAND_GRACE_MS,
  };
}

const INTERRUPTS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

export type Interrupts = {
  /** Aborts on the first interrupt. */
  readonly signal: AbortSignal;
  /** Calls the listener on every interrupt from now on. */
  onInterrupt(listener: (name: NodeJS.Signals) => void): () => void;
  dispose(): void;
};

/**
 * An abort signal for Ctrl-C, SIGTERM and a closed terminal. The ballast runs in its own process
 * group and would survive the terminal, so SIGHUP has to end the hold too. The listeners stay
 * until `dispose`, so a second Ctrl-C does not cut the release short.
 */
export function interruptSignal(): Interrupts {
  const controller = new AbortController();
  const listeners = new Set<(name: NodeJS.Signals) => void>();
  const onInterrupt = (name: NodeJS.Signals): void => {
    controller.abort(new Error(`interrupted by ${name}`));
    for (const listener of listeners) listener(name);
  };
  for (const name of INTERRUPTS) process.on(name, onInterrupt);
  return {
    signal: controller.signal,
    onInterrupt: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    dispose: () => {
      for (const name of INTERRUPTS) process.off(name, onInterrupt);
    },
  };
}

/**
 * Holds the memory cap until `signal` aborts or, with a command, until that command ends. Under
 * `bench.lock`: sweeps orphaned ballast, places the ballast, reports it through `onHeld` and
 * checks it every `checkMs`. However the hold ends, the command ends before the ballast is
 * released and the ballast before the lock. Throws `HoldRefusedError` when the cap is not
 * enforced and verified, `HoldLostError` when the ballast goes away.
 */
export async function holdBallast(
  options: HoldOptions,
  collaborators: HoldCollaborators,
): Promise<HoldOutcome> {
  const { signal, warn } = options;
  const c = collaborators;
  let held = false;
  try {
    const lock = await acquireBenchLock({
      path: c.lockPath,
      wait: options.wait === true,
      onWarning: warn,
      signal,
      // The caller's signal ends the hold; the lock must outlive the ballast.
      releaseOnSignals: false,
    });
    let allowSleep: (() => void) | undefined;
    try {
      await c.sweepBallast(ballastRunDir(c.lockPath), warn);
      signal.throwIfAborted();
      allowSleep = c.keepAwake(warn);
      const host = await c.probeHost();
      const tools = c.ballastTools(warn);
      const placed = await placeBallast(
        { enforcedGb: options.enforcedGb, host, freeBytes: c.freeMemory(), signal },
        tools,
      );
      let ending: Ending;
      try {
        signal.throwIfAborted();
        const cap = verifiedCap(placed, options.enforcedGb);
        const start = await readMemory(c);
        signal.throwIfAborted();
        held = true;
        options.onHeld({ host, ...cap });
        ending = await holdUntilEnd(options, c, createMonitor(placed, tools, c, start));
      } finally {
        await placed.release?.();
      }
      options.onReleased?.(ending.report);
      if (ending.lost !== undefined) throw ending.lost;
      return {
        outcome: 'released',
        ...(ending.status === undefined ? {} : { status: ending.status }),
      };
    } finally {
      allowSleep?.();
      await lock.release();
    }
  } catch (error) {
    // Once held, an error is a real one (a failed release), interrupted or not.
    if (signal.aborted && !held) return { outcome: 'interrupted' };
    throw error;
  }
}

type Ending = {
  readonly report: HoldReport;
  readonly status?: number;
  readonly lost?: HoldLostError;
};

/** Watches the ballast until the signal or the end of the command; no command outlives this. */
async function holdUntilEnd(
  options: HoldOptions,
  c: HoldCollaborators,
  monitor: Monitor,
): Promise<Ending> {
  const { command, signal, warn } = options;
  if (command === undefined) {
    const lost = await monitor.watch(signal);
    return { report: await monitor.report(), ...(lost === undefined ? {} : { lost }) };
  }
  const running = c.startCommand(command.argv, warn);
  const ended = new AbortController();
  const status = running.ended.then((value) => {
    ended.abort();
    return value;
  });
  const stopForwarding = command.onInterrupt((name) => {
    if (mustForward(name, c.hasTerminal())) running.kill(name);
  });
  try {
    const lost = await monitor.watch(ended.signal);
    if (lost !== undefined) {
      if (!ended.signal.aborted) warn('the cap is lost; ending the command');
      await endCommand(running, ended.signal, c.commandGraceMs);
      return { report: await monitor.report(), lost };
    }
    return { report: await monitor.report(), status: await status };
  } finally {
    await endCommand(running, ended.signal, c.commandGraceMs);
    stopForwarding();
  }
}

/** SIGTERM, then SIGKILL after the grace period. Does nothing to a command that has ended. */
async function endCommand(
  running: RunningCommand,
  ended: AbortSignal,
  graceMs: number,
): Promise<void> {
  if (ended.aborted) return;
  running.kill('SIGTERM');
  await delay(graceMs, undefined, { signal: ended }).catch(() => undefined);
  if (!ended.aborted) running.kill('SIGKILL');
  await running.ended;
}

/** A sample for the report; a probe that fails is an unknown value, not the end of the hold. */
function readMemory(c: HoldCollaborators): Promise<HoldMemory> {
  return c.sampleMemory().catch(() => ({ swapUsedBytes: null, pressure: null }));
}

function verifiedCap(
  placed: PlacedBallast,
  enforcedGb: number,
): { capBytes: number; ballastBytes: number } {
  const { enforcement } = placed;
  const why = placed.notApplied === undefined ? '' : `: ${placed.notApplied}`;
  if (enforcement.mode !== 'enforced') {
    throw new HoldRefusedError(`the cap is not enforced, so nothing is held${why}`);
  }
  if (placed.notApplied !== undefined || (placed.release && !enforcement.wiredVerified)) {
    throw new HoldRefusedError(`the cap is not verified, so nothing is held${why}`);
  }
  if (placed.release === undefined) {
    throw new HoldRefusedError(
      `there is nothing to hold: no more than ${enforcedGb} GB is free already. ` +
        'Close other programs and try again',
    );
  }
  return { capBytes: enforcement.capBytes, ballastBytes: enforcement.ballastBytes };
}

type Monitor = {
  /** Checks the ballast until `until` aborts and once more then. Returns the loss, if any. */
  watch(until: AbortSignal): Promise<HoldLostError | undefined>;
  /** What was seen so far; takes the last memory sample. */
  report(): Promise<HoldReport>;
};

function createMonitor(
  placed: PlacedBallast,
  tools: BallastTools,
  c: HoldCollaborators,
  start: HoldMemory,
): Monitor {
  const startedAt = tools.now();
  let lastGoodAt = c.timestamp();
  let unreadable = 0;
  let worstPressure = start.pressure;
  let isLost = false;

  const sample = async (): Promise<HoldMemory> => {
    const memory = await readMemory(c);
    worstPressure = worsePressure(worstPressure, memory.pressure);
    return memory;
  };

  const check = async (): Promise<string | undefined> => {
    const checkedAt = c.timestamp();
    const alive = placed.pid !== undefined && c.isAlive(placed.pid);
    const result = await tools.run(tools.vmStatPath, []);
    if (!alive) return 'its process ended';
    const memory = result.status === 'ok' ? parseMemorySnapshot(result.stdout) : null;
    if (memory === null) {
      unreadable += 1;
      if (unreadable < HOLD_MAX_UNREADABLE) return undefined;
      return `vm_stat was unreadable ${unreadable} times in a row`;
    }
    if (memory.wiredBytes < (placed.minimumWiredBytes ?? 0)) {
      return 'wired memory dropped below the size of the ballast';
    }
    unreadable = 0;
    lastGoodAt = checkedAt;
    return undefined;
  };

  return {
    async watch(until) {
      for (;;) {
        await delay(c.checkMs, undefined, { signal: until }).catch(() => undefined);
        // Read before the check: the last check starts after the end, so it covers all of it.
        const last = until.aborted;
        const why = await check();
        if (why !== undefined) {
          isLost = true;
          return new HoldLostError(why, lastGoodAt);
        }
        if (last) return undefined;
        await sample();
      }
    },
    async report() {
      const heldMs = tools.now() - startedAt;
      const end = await sample();
      return {
        heldMs,
        swapStartBytes: start.swapUsedBytes,
        swapEndBytes: end.swapUsedBytes,
        worstPressure,
        ballast: isLost ? 'lost' : unreadable > 0 ? 'unconfirmed' : 'wired',
      };
    },
  };
}
