// Tear-down of launched engines on SIGINT, SIGTERM and process exit. An engine runs in its own
// process group, so a stop reaches the helpers it started; for the same reason a Ctrl-C in the
// terminal never reaches it. Without this guard it would outlive memfit and keep the model in
// memory. Node builtins only.

type GuardSignal = 'SIGINT' | 'SIGTERM';
type GuardEvent = GuardSignal | 'exit';

/** The part of `process` the guard needs; injectable for tests. */
export type GuardHost = {
  readonly pid: number;
  prependListener(event: GuardEvent, listener: () => void): unknown;
  removeListener(event: GuardEvent, listener: () => void): unknown;
  listenerCount(event: GuardSignal): number;
  kill(pid: number, signal: NodeJS.Signals): unknown;
};

export type EngineGuard = {
  /**
   * Guards one engine process group from now on. The returned function ends the guard; call it
   * once the engine has exited.
   */
  watch(pgid: number): () => void;
  /** Number of guarded process groups. */
  readonly size: number;
};

/**
 * A guard that, while at least one engine is watched, listens for SIGINT, SIGTERM and `exit` and
 * SIGKILLs every watched process group. There is no grace period: the process is about to end.
 *
 * Its listeners go first, so an engine is signalled before the bench lock is released. After a
 * signal it re-raises only if no other listener is left; otherwise the last one does, the same
 * rule the bench lock and the ballast registry follow.
 */
export function createEngineGuard(host: GuardHost = process): EngineGuard {
  const groups = new Set<number>();
  let attached = false;

  const killAll = (): void => {
    for (const pgid of groups) {
      try {
        host.kill(-pgid, 'SIGKILL');
      } catch {
        // The group is already gone.
      }
    }
  };

  const onSignal = (signal: GuardSignal): void => {
    detach();
    killAll();
    // Ours was the only handler: restore the default action, which ends the process.
    if (host.listenerCount(signal) === 0) host.kill(host.pid, signal);
  };
  const onSigint = (): void => onSignal('SIGINT');
  const onSigterm = (): void => onSignal('SIGTERM');
  const onExit = (): void => killAll();

  function attach(): void {
    if (attached) return;
    attached = true;
    host.prependListener('SIGINT', onSigint);
    host.prependListener('SIGTERM', onSigterm);
    host.prependListener('exit', onExit);
  }
  function detach(): void {
    if (!attached) return;
    attached = false;
    host.removeListener('SIGINT', onSigint);
    host.removeListener('SIGTERM', onSigterm);
    host.removeListener('exit', onExit);
  }

  return {
    watch(pgid) {
      // 0 and 1 are not an engine: a kill of -1 would reach every process of the user.
      if (!Number.isSafeInteger(pgid) || pgid <= 1) return () => undefined;
      groups.add(pgid);
      attach();
      return () => {
        groups.delete(pgid);
        if (groups.size === 0) detach();
      };
    },
    get size() {
      return groups.size;
    },
  };
}

/** The process-wide guard `launchRecipe` uses unless it is given another one. */
export const engineGuard: EngineGuard = createEngineGuard();
