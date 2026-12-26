// The `--enforced N` ballast (ADR 0002 §4): wire RAM − N − baseline bytes so that only N GB
// stay free for the engine. A filler GGUF is written and wired by `llama-server --mlock`, else
// by `vmtouch -l`; if neither wires it, the run falls back to `unenforced` and says why, which
// makes its record INVALID. memfit never raises `vm.user_wire_limit` and never runs anything as
// root.
import { join } from 'node:path';
import type { BallastStarter, EnforcementReport, HostReport } from '@memfit/contracts';
import { parseSwapUsage, type RunCommand } from '@memfit/footprint';
import { ballastBytes, capBytesOf, GIB, parseMemorySnapshot } from './ballast-size.ts';
import type { MemorySnapshot } from './ballast-size.ts';
import { planFiller, type FillerPlan, type FillerShape } from './gguf-filler.ts';
import type { BallastHandle, BallastRegistry } from './registry.ts';

/** Free disk the filler must leave on its volume. */
export const DISK_MARGIN_BYTES = 2 * GIB;
/** Share of the filler that must show up as newly wired memory. */
export const WIRED_SHARE = 0.9;

/** A running process that holds the ballast wired. `stop()` is idempotent. */
export type BallastProcess = { readonly pid: number; stop(): Promise<void> };

/** Every external effect of the ballast; the gate injects fakes only. */
export type BallastTools = {
  /** Runs `vm_stat` and `sysctl`. */
  readonly run: RunCommand;
  readonly vmStatPath: string;
  readonly sysctlPath: string;
  /** Directory of filler files (created 0700 if missing). */
  readonly runDir: string;
  readonly mkdir: (path: string) => Promise<void>;
  readonly writeFiller: (path: string, plan: FillerPlan, signal: AbortSignal) => Promise<void>;
  /** Removes a file; a missing file is not an error. */
  readonly removeFile: (path: string) => Promise<void>;
  /** Starts `llama-server --mlock` on the filler and resolves once it is healthy. */
  readonly startLlama: (
    llamaServer: string,
    filler: string,
    signal: AbortSignal,
  ) => Promise<BallastProcess>;
  /** Starts `vmtouch -l` on the filler (it locks and stays in the foreground). */
  readonly startVmtouchLock: (
    vmtouch: string,
    filler: string,
    signal: AbortSignal,
  ) => Promise<BallastProcess>;
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly now: () => number;
  readonly warn: (message: string) => void;
  readonly registry: BallastRegistry;
  readonly shape: FillerShape;
  /** Used in the filler's file name. */
  readonly pid: number;
  /** How often and how long to look for the wired ballast after a start. */
  readonly pollMs: number;
  readonly wireTimeoutMs: number;
};

export type BallastRequest = {
  readonly enforcedGb: number;
  readonly host: HostReport;
  /** Free memory at preflight, reported when the cap cannot be enforced. */
  readonly freeBytes: number;
  readonly signal?: AbortSignal;
};

export type PlacedBallast = {
  /** The process that holds the ballast; present only when a ballast is in place. */
  readonly pid?: number;
  readonly minimumWiredBytes?: number;
  readonly enforcement: EnforcementReport;
  /** Why the cap is not in force or not verified; absent only for a verified cap. */
  readonly notApplied?: string;
  /** Stops the ballast and removes its filler; present only when a ballast is in place. */
  readonly release?: () => Promise<void>;
};

const gib = (bytes: number): string => `${(bytes / GIB).toFixed(2)} GiB`;
const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function snapshot(tools: BallastTools): Promise<MemorySnapshot | null> {
  const result = await tools.run(tools.vmStatPath, []);
  return result.status === 'ok' ? parseMemorySnapshot(result.stdout) : null;
}

async function sysctlNumber(tools: BallastTools, name: string): Promise<number | null> {
  const result = await tools.run(tools.sysctlPath, ['-n', name]);
  if (result.status !== 'ok') return null;
  const value = Number(result.stdout.trim());
  return result.stdout.trim() !== '' && Number.isFinite(value) ? value : null;
}

async function swapUsed(tools: BallastTools): Promise<number | null> {
  const result = await tools.run(tools.sysctlPath, ['-n', 'vm.swapusage']);
  return result.status === 'ok' ? parseSwapUsage(result.stdout) : null;
}

/** Read-only sizing and constraints shared by the preview and actual placement. */
export async function inspectBallast(enforcedGb: number, host: HostReport, tools: BallastTools) {
  const capBytes = capBytesOf(enforcedGb);
  const before = await snapshot(tools);
  const target =
    before === null ? null : ballastBytes(host.memBytes, capBytes, before.baselineBytes);
  const plan = target === null ? null : planFiller(target, tools.shape);
  const wireLimit = plan === null ? null : await sysctlNumber(tools, 'vm.user_wire_limit');
  const wireCheck =
    target === null
      ? 'unknown'
      : !plan
        ? 'unneeded'
        : wireLimit === null
          ? 'unknown'
          : plan.totalBytes > wireLimit
            ? 'fail'
            : 'pass';
  let reason: string | null =
    before === null ? 'vm_stat is unreadable, so the baseline is unknown' : null;
  if (plan !== null) {
    if (wireLimit !== null && wireCheck === 'fail') {
      reason =
        `the ballast (${gib(plan.totalBytes)}) exceeds vm.user_wire_limit (${gib(wireLimit)}); ` +
        'raising that limit needs root, which memfit does not use';
    } else if (plan.totalBytes + DISK_MARGIN_BYTES > host.diskFreeBytes) {
      reason =
        `the filler needs ${gib(plan.totalBytes + DISK_MARGIN_BYTES)} of free disk, ` +
        `${gib(host.diskFreeBytes)} is free`;
    } else if (!host.tools.llamaServer && !host.tools.vmtouch) {
      reason = 'neither llama-server nor vmtouch is installed';
    }
  }
  return { capBytes, before, target, plan, wireLimit, wireCheck, reason } as const;
}

let sequence = 0;

/**
 * Places the ballast for `--enforced N`. Resolves `enforced` with a `release` once the filler is
 * wired, or `unenforced` (with a warning) when it cannot be. Rejects only when aborted, after
 * the ballast is gone. Every placement is registered, so SIGINT/SIGTERM tear it down too.
 */
export async function placeBallast(
  request: BallastRequest,
  tools: BallastTools,
): Promise<PlacedBallast> {
  const { enforcedGb, host, freeBytes } = request;
  request.signal?.throwIfAborted();
  const { before, capBytes, plan, wireLimit, reason } = await inspectBallast(
    enforcedGb,
    host,
    tools,
  );
  const unenforced = (why: string): PlacedBallast => {
    tools.warn(`--enforced ${enforcedGb} GB not applied, the run is unenforced: ${why}`);
    return {
      enforcement: { mode: 'unenforced', freeBytes, requestedBytes: capBytes, reason: why },
      notApplied: why,
    };
  };

  if (reason !== null || before === null) return unenforced(reason ?? 'baseline is unknown');
  if (plan === null) {
    return {
      enforcement: {
        mode: 'enforced',
        capBytes,
        ballastBytes: 0,
        wiredVerified: true,
        baselineBytes: before.baselineBytes,
      },
    };
  }
  const { llamaServer, vmtouch } = host.tools;
  const starters: Starter[] = [];
  if (llamaServer !== null) {
    starters.push({
      name: 'llama-server --mlock',
      start: (filler, signal) => tools.startLlama(llamaServer, filler, signal),
    });
  }
  if (vmtouch !== null) {
    starters.push({
      name: 'vmtouch -l',
      start: (filler, signal) => tools.startVmtouchLock(vmtouch, filler, signal),
    });
  }

  const swapBefore = await swapUsed(tools);
  sequence += 1;
  const filler = join(tools.runDir, `ballast-${tools.pid}-${sequence}.gguf`);
  const controller = new AbortController();
  const forward = (): void => controller.abort(request.signal?.reason);
  request.signal?.addEventListener('abort', forward, { once: true });
  const handle = tools.registry.register(filler, controller);
  const work = place(
    { plan, filler, capBytes, before, swapBefore, wireLimit, starters, handle, unenforced },
    tools,
    controller.signal,
  );
  handle.track(work);
  try {
    return await work;
  } finally {
    request.signal?.removeEventListener('abort', forward);
  }
}

type Starter = {
  readonly name: BallastStarter;
  readonly start: (filler: string, signal: AbortSignal) => Promise<BallastProcess>;
};

type Placement = {
  readonly plan: FillerPlan;
  readonly filler: string;
  readonly capBytes: number;
  readonly before: MemorySnapshot;
  readonly swapBefore: number | null;
  readonly wireLimit: number | null;
  readonly starters: readonly Starter[];
  readonly handle: BallastHandle;
  readonly unenforced: (why: string) => PlacedBallast;
};

async function place(
  p: Placement,
  tools: BallastTools,
  signal: AbortSignal,
): Promise<PlacedBallast> {
  let running: BallastProcess | null = null;
  const stopRunning = async (): Promise<void> => {
    const current = running;
    running = null;
    if (current !== null) await current.stop();
    p.handle.setGroup(null);
  };
  let cleaned: Promise<void> | undefined;
  const cleanup = (): Promise<void> => {
    cleaned ??= (async () => {
      try {
        await stopRunning();
      } finally {
        await tools.removeFile(p.filler).catch(() => undefined);
        p.handle.unregister();
      }
    })();
    return cleaned;
  };

  try {
    await tools.mkdir(tools.runDir);
    await tools.writeFiller(p.filler, p.plan, signal);
    const failures: string[] = [];
    for (const starter of p.starters) {
      signal.throwIfAborted();
      try {
        running = await starter.start(p.filler, signal);
        p.handle.setGroup(running.pid);
        if (await waitWired(p, tools, signal)) {
          const swapAfter = await swapUsed(tools);
          const notSwapped =
            p.swapBefore !== null && swapAfter !== null && swapAfter <= p.swapBefore;
          const unverified =
            `ballast is wired, but swap grew or is unreadable (${p.swapBefore ?? '?'} → ` +
            `${swapAfter ?? '?'} bytes)`;
          if (!notSwapped) tools.warn(`${unverified}; wiredVerified is false`);
          const release = (): Promise<void> => {
            const done = cleanup();
            p.handle.track(done);
            return done;
          };
          return {
            pid: running.pid,
            enforcement: {
              mode: 'enforced',
              capBytes: p.capBytes,
              ballastBytes: p.plan.totalBytes,
              wiredVerified: notSwapped,
              baselineBytes: p.before.baselineBytes,
              starter: starter.name,
              ...(p.wireLimit !== null && Number.isSafeInteger(p.wireLimit) && p.wireLimit >= 0
                ? { userWireLimitBytes: p.wireLimit }
                : {}),
            },
            ...(notSwapped ? {} : { notApplied: unverified }),
            minimumWiredBytes: p.before.wiredBytes + WIRED_SHARE * p.plan.totalBytes,
            release,
          };
        }
        failures.push(`${starter.name}: not wired within ${tools.wireTimeoutMs} ms`);
      } catch (error) {
        if (signal.aborted) throw error;
        failures.push(`${starter.name}: ${message(error)}`);
      }
      await stopRunning();
    }
    await cleanup();
    return p.unenforced(`the ballast could not be wired (${failures.join('; ')})`);
  } catch (error) {
    await cleanup();
    if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : error;
    return p.unenforced(message(error));
  }
}

/** Polls `vm_stat` until the wired count grew by `WIRED_SHARE` of the filler, or times out. */
async function waitWired(p: Placement, tools: BallastTools, signal: AbortSignal): Promise<boolean> {
  const needed = p.before.wiredBytes + WIRED_SHARE * p.plan.totalBytes;
  const deadline = tools.now() + tools.wireTimeoutMs;
  for (;;) {
    signal.throwIfAborted();
    const now = await snapshot(tools);
    if (now !== null && now.wiredBytes >= needed) return true;
    if (tools.now() >= deadline) return false;
    await tools.sleep(tools.pollMs, signal);
  }
}
