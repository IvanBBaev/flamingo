import { assert, ctor, eq, flush } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';
import { track } from '../support.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-04-mutex',
  title: 'FIFO async mutex',
  category: 'async',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['Mutex'],
  signature: `export class Mutex {
  get locked(): boolean;
  lock(): Promise<() => void>;
  runExclusive<T>(fn: () => T | Promise<T>): Promise<T>;
}`,
  prompt: `Implement a class \`Mutex\` for async code.

- \`lock()\` returns a promise that fulfils with a \`release\` function once the caller holds the
  mutex. If the mutex is free and nobody waits, the caller gets it immediately; otherwise the
  caller waits.
- Waiters get the mutex strictly in the order they called \`lock()\` (first in, first out).
- Calling \`release\` hands the mutex to the oldest waiter, or makes it free if nobody waits.
  Calling the same \`release\` function again does nothing.
- \`locked\` is \`true\` while someone holds the mutex.
- \`runExclusive(fn)\` locks, runs \`fn\`, releases whether \`fn\` returns, throws or rejects, and
  fulfils with \`fn\`'s result or rejects with its error.`,
};

type MutexLike = {
  readonly locked: boolean;
  lock(): Promise<() => void>;
  runExclusive<T>(fn: () => T | Promise<T>): Promise<T>;
};
type MutexCtor = new () => MutexLike;

export async function check(mod: CandidateModule): Promise<void> {
  const Mutex = ctor<MutexCtor>(mod, 'Mutex');
  const m = new Mutex();
  eq(m.locked, false, 'starts free');

  const first = track(m.lock());
  await flush();
  eq(first.state, 'fulfilled', 'free mutex is granted at once');
  eq(m.locked, true, 'locked while held');
  const releaseFirst = first.value;
  assert.ok(typeof releaseFirst === 'function', 'lock() yields a release function');

  const order: string[] = [];
  const releases = new Map<string, () => void>();
  for (const name of ['a', 'b', 'c']) {
    void m.lock().then((release) => {
      order.push(name);
      releases.set(name, release);
    });
  }
  await flush();
  eq(order, [], 'waiters wait while the mutex is held');

  releaseFirst();
  await flush();
  eq(order, ['a'], 'release hands over to exactly one waiter, the oldest');
  releaseFirst();
  await flush();
  eq(order, ['a'], 'a second call of the same release does nothing');

  releases.get('a')?.();
  await flush();
  eq(order, ['a', 'b'], 'FIFO: b after a');
  releases.get('b')?.();
  await flush();
  eq(order, ['a', 'b', 'c'], 'FIFO: c after b');
  releases.get('c')?.();
  await flush();
  eq(m.locked, false, 'free after the last release');

  const trace: string[] = [];
  const boom = new Error('boom');
  const r1 = track(
    m.runExclusive(async () => {
      trace.push('r1 start');
      await flush(1);
      trace.push('r1 end');
      throw boom;
    }),
  );
  const r2 = track(
    m.runExclusive(() => {
      trace.push('r2');
      return 'two';
    }),
  );
  await flush(10);
  eq(trace, ['r1 start', 'r1 end', 'r2'], 'runExclusive serialises the callbacks');
  eq(r1.state, 'rejected', 'runExclusive rejects with the callback error');
  assert.equal(r1.error, boom, 'same error object');
  eq(r2.value, 'two', 'runExclusive fulfils with the callback result');
  eq(m.locked, false, 'released after a rejection too');
}
