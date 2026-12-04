// Tear-down of live ballasts on SIGINT, SIGTERM and process exit. A ballast is a wired process
// plus a filler file of up to tens of GB; neither may outlive memfit. Node builtins only.
import { unlinkSync } from 'node:fs';

/** The part of `process` the registry needs; injectable for tests. */
export type SignalHost = {
  readonly pid: number;
  on(event: 'SIGINT' | 'SIGTERM' | 'exit', listener: () => void): unknown;
  off(event: 'SIGINT' | 'SIGTERM' | 'exit', listener: () => void): unknown;
  listenerCount(event: 'SIGINT' | 'SIGTERM'): number;
  kill(pid: number, signal: NodeJS.Signals): unknown;
};

/** One registered ballast. */
export type BallastHandle = {
  /** The process group of the ballast process once it runs; `null` once it is stopped. */
  setGroup(pgid: number | null): void;
  /** Work (placement, release) a signal handler waits for before it re-raises the signal. */
  track(work: Promise<unknown>): void;
  /** Done: the process is stopped and the filler removed. */
  unregister(): void;
};

export type BallastRegistry = {
  /** Registers a filler file and the controller that aborts its placement. */
  register(fillerPath: string, controller: AbortController): BallastHandle;
  /** Number of registered ballasts. */
  readonly size: number;
};

export type RegistryOptions = {
  readonly host?: SignalHost;
  readonly unlink?: (path: string) => void;
  /** How long a signal handler waits for tracked work before it re-raises (default 10 s). */
  readonly settleMs?: number;
};

type Entry = {
  readonly filler: string;
  readonly controller: AbortController;
  pgid: number | null;
  readonly work: Set<Promise<unknown>>;
};

/**
 * A registry that, while at least one ballast is registered, listens for SIGINT and SIGTERM:
 * it aborts every placement, SIGKILLs every ballast process group, removes every filler, waits
 * for tracked work to settle (bounded), cleans up once more and then re-raises the signal if no
 * other listener handles it, so the process still ends the way the user asked. On `exit` it
 * only does the synchronous part.
 */
export function createBallastRegistry(options: RegistryOptions = {}): BallastRegistry {
  const host = options.host ?? process;
  const unlink = options.unlink ?? unlinkSync;
  const settleMs = options.settleMs ?? 10_000;
  const entries = new Set<Entry>();
  let attached = false;

  const sweep = (list: readonly Entry[]): void => {
    for (const entry of list) {
      if (entry.pgid !== null) {
        try {
          host.kill(-entry.pgid, 'SIGKILL');
        } catch {
          // The group is already gone.
        }
      }
      try {
        unlink(entry.filler);
      } catch {
        // Not created yet, or already removed.
      }
    }
  };

  const onSignal = (signal: 'SIGINT' | 'SIGTERM'): void => {
    detach();
    const list = [...entries];
    for (const entry of list) entry.controller.abort(new Error(`interrupted by ${signal}`));
    sweep(list);
    const work = list.flatMap((entry) => [...entry.work]);
    const settle =
      work.length === 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, settleMs);
            void Promise.allSettled(work).then(() => {
              clearTimeout(timer);
              resolve();
            });
          });
    void settle.then(() => {
      sweep(list);
      if (host.listenerCount(signal) === 0) host.kill(host.pid, signal);
    });
  };
  const onSigint = (): void => onSignal('SIGINT');
  const onSigterm = (): void => onSignal('SIGTERM');
  const onExit = (): void => sweep([...entries]);

  function attach(): void {
    if (attached) return;
    attached = true;
    host.on('SIGINT', onSigint);
    host.on('SIGTERM', onSigterm);
    host.on('exit', onExit);
  }
  function detach(): void {
    if (!attached) return;
    attached = false;
    host.off('SIGINT', onSigint);
    host.off('SIGTERM', onSigterm);
    host.off('exit', onExit);
  }

  return {
    register(fillerPath, controller) {
      const entry: Entry = { filler: fillerPath, controller, pgid: null, work: new Set() };
      entries.add(entry);
      attach();
      return {
        setGroup(pgid) {
          // 0 and 1 are not a ballast: a kill of -1 would reach every process of the user.
          entry.pgid = pgid !== null && Number.isSafeInteger(pgid) && pgid > 1 ? pgid : null;
        },
        track(work) {
          entry.work.add(work);
          void work.then(
            () => entry.work.delete(work),
            () => entry.work.delete(work),
          );
        },
        unregister() {
          entries.delete(entry);
          if (entries.size === 0) detach();
        },
      };
    },
    get size() {
      return entries.size;
    },
  };
}

/** The process-wide registry the real cache phase uses. */
export const ballastRegistry: BallastRegistry = createBallastRegistry();
