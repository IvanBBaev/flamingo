// `memfit hold`: the `--enforced N` ballast (ADR 0002 §4) for a program memfit does not start.
// `bench` goes on without a cap when the ballast cannot be placed and says so in the record.
// Here there is no record, so anything less than a verified cap is a refusal.
import { setTimeout as delay } from 'node:timers/promises';
import type { HostReport } from '@memfit/contracts';
import { acquireBenchLock, pidIsAlive } from '../lock/index.ts';
import { parseMemorySnapshot } from '../phases/cache/ballast-size.ts';
import { placeBallast, type BallastTools, type PlacedBallast } from '../phases/cache/ballast.ts';
import { ballastRunDir } from '../phases/cache/sweep.ts';
import { realBallastTools } from '../phases/cache/tools.ts';
import { defaultCollaborators, type BenchCollaborators } from '../runner/index.ts';

/** How often a held ballast is checked. */
export const HOLD_CHECK_MS = 5_000;
/** `vm_stat` readings that may fail in a row before the ballast counts as lost. */
export const HOLD_MAX_UNREADABLE = 3;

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
};

/** A ballast in place, as reported to the caller. */
export type HeldCap = {
  readonly host: HostReport;
  readonly capBytes: number;
  readonly ballastBytes: number;
};

export type HoldOptions = {
  readonly enforcedGb: number;
  /** Wait for a busy bench lock instead of failing with `BenchLockBusyError`. */
  readonly wait?: boolean;
  /** Ends the hold. */
  readonly signal: AbortSignal;
  /** Called once the ballast is in place and verified. */
  readonly onHeld: (held: HeldCap) => void;
  readonly warn: (message: string) => void;
};

/** `released`: held until the signal. `interrupted`: the signal came before it was in place. */
export type HoldOutcome = 'released' | 'interrupted';

export function defaultHoldCollaborators(): HoldCollaborators {
  const { probeHost, freeMemory, lockPath, sweepBallast, timestamp } = defaultCollaborators();
  return {
    probeHost,
    freeMemory,
    lockPath,
    sweepBallast,
    timestamp,
    ballastTools: (warn) => realBallastTools({ warn }),
    isAlive: pidIsAlive,
    checkMs: HOLD_CHECK_MS,
  };
}

const INTERRUPTS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/**
 * An abort signal for Ctrl-C, SIGTERM and a closed terminal. The ballast runs in its own process
 * group and would survive the terminal, so SIGHUP has to end the hold too. The listeners stay
 * until `dispose`, so a second Ctrl-C does not cut the release short.
 */
export function interruptSignal(): { readonly signal: AbortSignal; dispose(): void } {
  const controller = new AbortController();
  const onInterrupt = (name: NodeJS.Signals): void =>
    controller.abort(new Error(`interrupted by ${name}`));
  for (const name of INTERRUPTS) process.on(name, onInterrupt);
  return {
    signal: controller.signal,
    dispose: () => {
      for (const name of INTERRUPTS) process.off(name, onInterrupt);
    },
  };
}

/**
 * Holds the memory cap until `signal` aborts. Under `bench.lock`: sweeps orphaned ballast, places
 * the ballast, reports it through `onHeld` and checks it every `checkMs`. The ballast is released
 * before the lock, however the hold ends. Throws `HoldRefusedError` when the cap is not enforced
 * and verified, `HoldLostError` when the ballast goes away.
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
    try {
      await c.sweepBallast(ballastRunDir(c.lockPath), warn);
      signal.throwIfAborted();
      const host = await c.probeHost();
      const tools = c.ballastTools(warn);
      const placed = await placeBallast(
        { enforcedGb: options.enforcedGb, host, freeBytes: c.freeMemory(), signal },
        tools,
      );
      try {
        signal.throwIfAborted();
        const cap = verifiedCap(placed, options.enforcedGb);
        held = true;
        options.onHeld({ host, ...cap });
        await watch(placed, tools, c, signal);
        return 'released';
      } finally {
        await placed.release?.();
      }
    } finally {
      await lock.release();
    }
  } catch (error) {
    // Once held, an error is a real one (a failed release), interrupted or not.
    if (signal.aborted && !held) return 'interrupted';
    throw error;
  }
}

function verifiedCap(
  placed: PlacedBallast,
  enforcedGb: number,
): { capBytes: number; ballastBytes: number } {
  const { enforcement } = placed;
  if (enforcement.mode !== 'enforced') {
    throw new HoldRefusedError('the cap is not enforced, so nothing is held');
  }
  if (placed.release === undefined) {
    throw new HoldRefusedError(
      `there is nothing to hold: no more than ${enforcedGb} GB is free already. ` +
        'Close other programs and try again',
    );
  }
  if (!enforcement.wiredVerified) {
    throw new HoldRefusedError('the ballast is not verified as wired, so it is not held');
  }
  return { capBytes: enforcement.capBytes, ballastBytes: enforcement.ballastBytes };
}

/** Resolves when `signal` aborts; throws `HoldLostError` when the ballast is gone. */
async function watch(
  placed: PlacedBallast,
  tools: BallastTools,
  c: HoldCollaborators,
  signal: AbortSignal,
): Promise<void> {
  let lastGoodAt = c.timestamp();
  let unreadable = 0;
  for (;;) {
    await delay(c.checkMs, undefined, { signal }).catch(() => undefined);
    if (signal.aborted) return;
    const checkedAt = c.timestamp();
    const alive = placed.pid !== undefined && c.isAlive(placed.pid);
    const result = await tools.run(tools.vmStatPath, []);
    // An interrupt during the check ends the ballast process too; that is not a loss.
    if (signal.aborted) return;
    if (!alive) throw new HoldLostError('its process ended', lastGoodAt);
    const memory = result.status === 'ok' ? parseMemorySnapshot(result.stdout) : null;
    if (memory === null) {
      unreadable += 1;
      if (unreadable < HOLD_MAX_UNREADABLE) continue;
      throw new HoldLostError(`vm_stat was unreadable ${unreadable} times in a row`, lastGoodAt);
    }
    if (memory.wiredBytes < (placed.minimumWiredBytes ?? 0)) {
      throw new HoldLostError('wired memory dropped below the size of the ballast', lastGoodAt);
    }
    unreadable = 0;
    lastGoodAt = checkedAt;
  }
}
