import { describe, expect, it } from 'vitest';
import { createBallastRegistry, type SignalHost } from './registry.ts';

type Event = 'SIGINT' | 'SIGTERM' | 'exit';

/** A process stand-in that records listeners and kills. */
function fakeHost(): SignalHost & {
  listeners: Map<Event, Set<() => void>>;
  kills: [number, string][];
  emit(event: Event): void;
} {
  const listeners = new Map<Event, Set<() => void>>();
  const kills: [number, string][] = [];
  return {
    pid: 4242,
    listeners,
    kills,
    on(event, listener) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
    },
    off(event, listener) {
      listeners.get(event)?.delete(listener);
    },
    listenerCount(event) {
      return listeners.get(event)?.size ?? 0;
    },
    kill(pid, signal) {
      kills.push([pid, signal]);
    },
    emit(event) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener();
    },
  };
}

const count = (host: ReturnType<typeof fakeHost>, event: Event): number =>
  host.listeners.get(event)?.size ?? 0;

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('ballast registry', () => {
  it('listens only while a ballast is registered', () => {
    const host = fakeHost();
    const registry = createBallastRegistry({ host, unlink: () => undefined });
    expect(count(host, 'SIGINT')).toBe(0);
    const a = registry.register('/run/a.gguf', new AbortController());
    const b = registry.register('/run/b.gguf', new AbortController());
    expect([count(host, 'SIGINT'), count(host, 'SIGTERM'), count(host, 'exit')]).toEqual([1, 1, 1]);
    a.unregister();
    expect(count(host, 'SIGINT')).toBe(1);
    b.unregister();
    expect([count(host, 'SIGINT'), count(host, 'SIGTERM'), count(host, 'exit')]).toEqual([0, 0, 0]);
    expect(registry.size).toBe(0);
  });

  it('AC3: on SIGINT aborts, kills the group, removes the filler, then re-raises', async () => {
    const host = fakeHost();
    const unlinked: string[] = [];
    const registry = createBallastRegistry({ host, unlink: (path) => unlinked.push(path) });
    const controller = new AbortController();
    const handle = registry.register('/run/ballast-1.gguf', controller);
    handle.setGroup(777);
    let finish = (): void => undefined;
    handle.track(new Promise<void>((resolve) => (finish = resolve)));

    host.emit('SIGINT');
    expect(controller.signal.aborted).toBe(true);
    expect(String(controller.signal.reason)).toMatch(/interrupted by SIGINT/);
    expect(host.kills).toEqual([[-777, 'SIGKILL']]);
    expect(unlinked).toEqual(['/run/ballast-1.gguf']);
    expect(count(host, 'SIGINT')).toBe(0);
    await tick();
    // Still waiting for the tracked placement: no re-raise yet.
    expect(host.kills).toHaveLength(1);

    finish();
    await tick();
    await tick();
    expect(host.kills).toEqual([
      [-777, 'SIGKILL'],
      [-777, 'SIGKILL'],
      [4242, 'SIGINT'],
    ]);
    expect(unlinked).toEqual(['/run/ballast-1.gguf', '/run/ballast-1.gguf']);
  });

  it('does not re-raise when another listener handles the signal', async () => {
    const host = fakeHost();
    const registry = createBallastRegistry({ host, unlink: () => undefined });
    registry.register('/run/x.gguf', new AbortController());
    host.on('SIGTERM', () => undefined);
    host.emit('SIGTERM');
    await tick();
    expect(host.kills).toEqual([]);
  });

  it('stops waiting for tracked work after settleMs', async () => {
    const host = fakeHost();
    const registry = createBallastRegistry({ host, unlink: () => undefined, settleMs: 5 });
    const handle = registry.register('/run/y.gguf', new AbortController());
    handle.track(new Promise(() => undefined));
    host.emit('SIGINT');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(host.kills).toEqual([[4242, 'SIGINT']]);
  });

  it('on exit only sweeps, and tolerates kill and unlink errors', () => {
    const host = fakeHost();
    host.kill = () => {
      throw new Error('ESRCH');
    };
    const registry = createBallastRegistry({
      host,
      unlink: () => {
        throw new Error('ENOENT');
      },
    });
    const controller = new AbortController();
    registry.register('/run/z.gguf', controller).setGroup(55);
    expect(() => host.emit('exit')).not.toThrow();
    expect(controller.signal.aborted).toBe(false);
  });

  it('never signals process group 0 or 1, or a non-integer group', () => {
    const host = fakeHost();
    const unlinked: string[] = [];
    const registry = createBallastRegistry({ host, unlink: (path) => unlinked.push(path) });
    for (const [index, pgid] of [0, 1, -5, Number.NaN, 2.5].entries()) {
      registry.register(`/run/bad-${index}.gguf`, new AbortController()).setGroup(pgid);
    }
    host.emit('exit');
    expect(host.kills).toEqual([]);
    expect(unlinked).toHaveLength(5);
  });
});
