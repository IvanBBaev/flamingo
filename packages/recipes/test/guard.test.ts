import { describe, expect, it } from 'vitest';
import { createEngineGuard } from '../src/index.ts';
import { fakeGuardHost } from './helpers.ts';

describe('engine guard', () => {
  it('listens only while an engine is watched', () => {
    const host = fakeGuardHost();
    const guard = createEngineGuard(host);
    expect(host.counts()).toEqual([0, 0, 0]);
    const a = guard.watch(5001);
    const b = guard.watch(5002);
    expect(host.counts()).toEqual([1, 1, 1]);
    expect(guard.size).toBe(2);
    a();
    expect(host.counts()).toEqual([1, 1, 1]);
    b();
    expect(host.counts()).toEqual([0, 0, 0]);
    expect(guard.size).toBe(0);
    expect(host.kills).toEqual([]);
  });

  it('on SIGINT kills every watched group and re-raises when it is the only listener', () => {
    const host = fakeGuardHost();
    const guard = createEngineGuard(host);
    guard.watch(5001);
    guard.watch(5002);
    host.emit('SIGINT');
    expect(host.kills).toEqual([
      [-5001, 'SIGKILL'],
      [-5002, 'SIGKILL'],
      [host.pid, 'SIGINT'],
    ]);
    expect(host.counts()).toEqual([0, 0, 0]);
  });

  it('on SIGTERM runs before the other listeners and leaves the re-raise to them', () => {
    const host = fakeGuardHost();
    const guard = createEngineGuard(host);
    const order: string[] = [];
    // Registered first, like the bench lock: it must still run after the guard.
    host.prependListener('SIGTERM', () => order.push(`lock after ${host.kills.length} kill`));
    guard.watch(5001);
    host.emit('SIGTERM');
    expect(order).toEqual(['lock after 1 kill']);
    expect(host.kills).toEqual([[-5001, 'SIGKILL']]);
  });

  it('on exit kills what is still watched, and nothing that was released', () => {
    const host = fakeGuardHost();
    const guard = createEngineGuard(host);
    const released = guard.watch(5001);
    guard.watch(5002);
    released();
    host.emit('exit');
    expect(host.kills).toEqual([[-5002, 'SIGKILL']]);
  });

  it('survives a group that is already gone', () => {
    const host = fakeGuardHost({
      onKill: (pid) => {
        if (pid === -5001) throw new Error('kill ESRCH');
      },
    });
    const guard = createEngineGuard(host);
    guard.watch(5001);
    guard.watch(5002);
    host.emit('SIGINT');
    expect(host.kills).toEqual([
      [-5001, 'SIGKILL'],
      [-5002, 'SIGKILL'],
      [host.pid, 'SIGINT'],
    ]);
  });

  it('never watches a process group of 1 or less', () => {
    const host = fakeGuardHost();
    const guard = createEngineGuard(host);
    for (const pgid of [1, 0, -7, 1.5, Number.NaN]) guard.watch(pgid)();
    guard.watch(1);
    expect(guard.size).toBe(0);
    expect(host.counts()).toEqual([0, 0, 0]);
    host.emit('SIGINT');
    expect(host.kills).toEqual([]);
  });

  it('guards again after a signal the process survived', () => {
    const host = fakeGuardHost();
    const guard = createEngineGuard(host);
    // Another listener keeps the process alive, so the guard does not re-raise.
    host.prependListener('SIGINT', () => undefined);
    const first = guard.watch(5001);
    host.emit('SIGINT');
    first();
    guard.watch(5002);
    expect(host.counts()).toEqual([2, 1, 1]);
    host.emit('SIGINT');
    expect(host.kills).toEqual([
      [-5001, 'SIGKILL'],
      [-5002, 'SIGKILL'],
    ]);
  });
});
