import { readFileSync, unlinkSync } from 'node:fs';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * `~/.memfit/bench.lock` (ADR 0002 §6): one bench run per machine. The lock is a file created
 * exclusively (`open` with `wx`) that holds the holder's PID and start time. A lock whose PID
 * no longer exists is stale and is taken over with a warning. Pure Node, no native API.
 */

/** Who holds the lock, as written into the lock file. */
export type LockHolder = {
  readonly pid: number;
  /** ISO time the holder took the lock. */
  readonly startedAt: string;
};

/** The lock is held by another live process and the caller did not ask to wait. */
export class BenchLockBusyError extends Error {
  override readonly name = 'BenchLockBusyError';
  readonly path: string;
  /** The holder, or null when the lock file could not be read. */
  readonly holder: LockHolder | null;
  constructor(path: string, holder: LockHolder | null) {
    super(
      holder === null
        ? `another bench is running (${path} is held); use --wait to wait for it`
        : `another bench is running (PID ${holder.pid} since ${holder.startedAt}, ${path}); ` +
            'use --wait to wait for it',
    );
    this.path = path;
    this.holder = holder;
  }
}

export type BenchLock = {
  readonly path: string;
  readonly holder: LockHolder;
  /** Removes the lock file if it is still ours; safe to call more than once. */
  release(): Promise<void>;
};

export type AcquireLockOptions = {
  readonly path: string;
  /** Wait for a busy lock instead of throwing `BenchLockBusyError`. */
  readonly wait?: boolean;
  /** Polling interval while waiting. */
  readonly pollMs?: number;
  /** Stops waiting (the promise rejects with the signal's reason). */
  readonly signal?: AbortSignal;
  /** Receives the stale-takeover and waiting messages. */
  readonly onWarning?: (message: string) => void;
  /** Overrides for tests. */
  readonly pid?: number;
  readonly now?: () => Date;
  readonly isAlive?: (pid: number) => boolean;
  /**
   * Release on SIGINT / SIGTERM and on process exit (default true). With no other listener
   * for the signal, the signal is re-raised after the release so the process still ends.
   */
  readonly releaseOnSignals?: boolean;
};

/** `<home>/.memfit/bench.lock`. */
export function defaultLockPath(home: string): string {
  return join(home, '.memfit', 'bench.lock');
}

export const DEFAULT_LOCK_POLL_MS = 500;

/**
 * A lock file that cannot be parsed is treated as being written (the holder creates it, then
 * writes) for this long after its last change; after that it is stale.
 */
export const LOCK_WRITE_GRACE_MS = 2000;

/** A takeover guard older than this belongs to a process that died while taking over. */
export const TAKEOVER_GUARD_STALE_MS = 10_000;

/** True while `pid` exists; EPERM means it exists but belongs to another user. */
export function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Parses lock file content; null for anything that is not a complete holder. */
export function parseLockHolder(text: string): LockHolder | null {
  try {
    const value = JSON.parse(text) as unknown;
    if (typeof value !== 'object' || value === null) return null;
    const { pid, startedAt } = value as Record<string, unknown>;
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return null;
    if (typeof startedAt !== 'string' || startedAt === '') return null;
    return { pid, startedAt };
  } catch {
    return null;
  }
}

function formatHolder(holder: LockHolder): string {
  return `${JSON.stringify({ pid: holder.pid, startedAt: holder.startedAt })}\n`;
}

function code(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

type Observed =
  | { readonly kind: 'gone' }
  | { readonly kind: 'live'; readonly holder: LockHolder | null }
  | { readonly kind: 'stale'; readonly text: string; readonly why: string };

/** Reads an existing lock file and decides whether its holder still runs. */
async function observe(
  path: string,
  isAlive: (pid: number) => boolean,
  ownPid: number,
  now: () => Date,
): Promise<Observed> {
  let text: string;
  let mtimeMs: number;
  try {
    [text, mtimeMs] = await Promise.all([
      readFile(path, 'utf8'),
      stat(path).then((info) => info.mtimeMs),
    ]);
  } catch (error) {
    if (code(error) === 'ENOENT') return { kind: 'gone' };
    throw error;
  }
  const holder = parseLockHolder(text);
  if (holder === null) {
    if (now().getTime() - mtimeMs < LOCK_WRITE_GRACE_MS) return { kind: 'live', holder: null };
    return { kind: 'stale', text, why: 'an unreadable lock file' };
  }
  // Our own PID in the file is a live holder: this process already runs a bench.
  if (holder.pid === ownPid || isAlive(holder.pid)) return { kind: 'live', holder };
  return { kind: 'stale', text, why: `a dead PID ${holder.pid} (since ${holder.startedAt})` };
}

/**
 * Removes a stale lock file whose content is still `staleText`. Only one process at a time
 * may do this (guarded by `<path>.takeover`, created exclusively), so a takeover never
 * removes a lock another process has just taken.
 */
async function removeStale(path: string, staleText: string, now: () => Date): Promise<boolean> {
  const guard = `${path}.takeover`;
  try {
    await writeFile(guard, `${process.pid}\n`, { flag: 'wx' });
  } catch (error) {
    if (code(error) !== 'EEXIST') throw error;
    try {
      const info = await stat(guard);
      if (now().getTime() - info.mtimeMs > TAKEOVER_GUARD_STALE_MS) await unlink(guard);
    } catch (inner) {
      if (code(inner) !== 'ENOENT') throw inner;
    }
    return false;
  }
  try {
    let current: string;
    try {
      current = await readFile(path, 'utf8');
    } catch (error) {
      if (code(error) === 'ENOENT') return true;
      throw error;
    }
    if (current !== staleText) return false;
    await unlink(path);
    return true;
  } finally {
    await unlink(guard).catch(() => undefined);
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason as Error);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Takes the bench lock. Busy: throws `BenchLockBusyError`, or with `wait` polls until the
 * holder is gone. Stale (dead PID): takes it over and warns.
 */
export async function acquireBenchLock(options: AcquireLockOptions): Promise<BenchLock> {
  const { path } = options;
  const ownPid = options.pid ?? process.pid;
  const now = options.now ?? (() => new Date());
  const isAlive = options.isAlive ?? pidIsAlive;
  const warn = options.onWarning ?? (() => undefined);
  const pollMs = Math.max(1, options.pollMs ?? DEFAULT_LOCK_POLL_MS);
  await mkdir(dirname(path), { recursive: true });

  let announcedWait = false;
  for (;;) {
    options.signal?.throwIfAborted();
    const holder: LockHolder = { pid: ownPid, startedAt: now().toISOString() };
    const content = formatHolder(holder);
    try {
      await writeFile(path, content, { flag: 'wx' });
      return lockHandle(path, holder, content, options.releaseOnSignals ?? true);
    } catch (error) {
      if (code(error) !== 'EEXIST') throw error;
    }

    const seen = await observe(path, isAlive, ownPid, now);
    if (seen.kind === 'gone') continue;
    if (seen.kind === 'stale') {
      if (await removeStale(path, seen.text, now)) {
        warn(`took over a stale bench lock from ${seen.why}: ${path}`);
        continue;
      }
    } else if (options.wait !== true) {
      throw new BenchLockBusyError(path, seen.holder);
    } else if (!announcedWait) {
      announcedWait = true;
      warn(
        seen.holder === null
          ? `waiting for the bench lock ${path}`
          : `waiting for the bench lock held by PID ${seen.holder.pid} (since ${seen.holder.startedAt})`,
      );
    }
    await sleep(seen.kind === 'stale' ? Math.min(pollMs, 50) : pollMs, options.signal);
  }
}

const SIGNALS = ['SIGINT', 'SIGTERM'] as const;

/** Removes the lock file synchronously if it still holds `content` (signal and exit paths). */
function releaseSync(path: string, content: string): void {
  try {
    if (readFileSync(path, 'utf8') === content) unlinkSync(path);
  } catch {
    // Already gone or unreadable: nothing of ours to remove.
  }
}

function lockHandle(
  path: string,
  holder: LockHolder,
  content: string,
  releaseOnSignals: boolean,
): BenchLock {
  let released = false;
  const onExit = () => releaseSync(path, content);
  const onSignal = (signal: NodeJS.Signals) => {
    releaseSync(path, content);
    detach();
    released = true;
    // Ours was the only handler: restore the default action, which ends the process.
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };
  const detach = () => {
    process.removeListener('exit', onExit);
    for (const signal of SIGNALS) process.removeListener(signal, onSignal);
  };
  if (releaseOnSignals) {
    process.once('exit', onExit);
    for (const signal of SIGNALS) process.once(signal, onSignal);
  }
  return {
    path,
    holder,
    async release() {
      if (released) return;
      released = true;
      detach();
      try {
        if ((await readFile(path, 'utf8')) === content) await unlink(path);
      } catch (error) {
        if (code(error) !== 'ENOENT') throw error;
      }
    },
  };
}
