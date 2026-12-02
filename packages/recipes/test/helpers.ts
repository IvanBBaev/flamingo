import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { GuardHost } from '../src/index.ts';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
export const RECIPE_IDS = [
  'bigmoeonedge',
  'colibri-metal',
  'llama-cpp-brew',
  'llama-cpp-master',
  'llama-cpp-pr33248',
] as const;

/** A loopback port that was free a moment ago. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** True while a process with this pid exists. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

type GuardEvent = 'SIGINT' | 'SIGTERM' | 'exit';

export type FakeGuardHost = GuardHost & {
  /** Every kill the guard asked for, in order. */
  readonly kills: [number, string][];
  /** Listener counts of SIGINT, SIGTERM and exit. */
  counts(): [number, number, number];
  emit(event: GuardEvent): void;
};

/**
 * A process stand-in for the engine guard: it records listeners and kills, and never signals
 * this process. `onKill` sees each kill and may carry it out or throw.
 */
export function fakeGuardHost(
  options: { onKill?: (pid: number, signal: NodeJS.Signals) => void } = {},
): FakeGuardHost {
  const listeners = new Map<GuardEvent, (() => void)[]>();
  const kills: [number, string][] = [];
  const of = (event: GuardEvent): (() => void)[] => listeners.get(event) ?? [];
  return {
    pid: 4242,
    kills,
    prependListener(event, listener) {
      listeners.set(event, [listener, ...of(event)]);
    },
    removeListener(event, listener) {
      listeners.set(
        event,
        of(event).filter((known) => known !== listener),
      );
    },
    listenerCount: (event) => of(event).length,
    kill(pid, signal) {
      kills.push([pid, signal]);
      options.onKill?.(pid, signal);
    },
    counts: () => [of('SIGINT').length, of('SIGTERM').length, of('exit').length],
    emit(event) {
      for (const listener of [...of(event)]) listener();
    },
  };
}
