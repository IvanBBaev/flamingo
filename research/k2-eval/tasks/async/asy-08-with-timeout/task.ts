import { assert, ctor, deferred, eq, flush, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';
import { FakeTimer, type Timer, track } from '../support.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-08-with-timeout',
  title: 'Promise timeout that cleans up its timer',
  category: 'async',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['withTimeout', 'TimeoutError'],
  signature: `export type Timer = {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
};
export class TimeoutError extends Error {
  constructor(ms: number);
}
export function withTimeout<T>(promise: Promise<T>, ms: number, timer: Timer): Promise<T>;`,
  prompt: `Implement \`withTimeout(promise, ms, timer)\` and the error class \`TimeoutError\`.

- \`new TimeoutError(ms)\` is an \`Error\` whose \`name\` is \`'TimeoutError'\` and whose \`message\`
  is \`timed out after <ms> ms\` (for example \`timed out after 250 ms\`).
- \`withTimeout\` returns a promise that settles like \`promise\` (same value or same error) if
  \`promise\` settles before \`ms\` milliseconds pass. Otherwise it rejects with
  \`new TimeoutError(ms)\` when the time is up, and a later settlement of \`promise\` is ignored
  (a late rejection must not surface as an unhandled rejection).
- All timing goes through the given \`timer\`: schedule exactly one timer with
  \`timer.setTimeout(callback, ms)\` (it returns an id); never use the global timers or read the
  clock. When \`promise\` settles first, cancel that timer with \`timer.clearTimeout(id)\`.`,
};

type WithTimeout = (promise: Promise<unknown>, ms: number, timer: Timer) => Promise<unknown>;
type TimeoutErrorCtor = new (ms: number) => Error;

export async function check(mod: CandidateModule): Promise<void> {
  const withTimeout = fn<WithTimeout>(mod, 'withTimeout');
  const TimeoutError = ctor<TimeoutErrorCtor>(mod, 'TimeoutError');

  const own = new TimeoutError(250);
  assert(own instanceof Error, 'TimeoutError extends Error');
  eq([own.name, own.message], ['TimeoutError', 'timed out after 250 ms'], 'TimeoutError fields');

  const timer = new FakeTimer();
  const early = deferred<number>();
  const t1 = track(withTimeout(early.promise, 100, timer));
  eq(timer.active, 1, 'one timer is scheduled');
  timer.advance(99);
  await flush();
  eq(t1.state, 'pending', 'still pending before the time is up');
  early.resolve(7);
  await flush();
  eq([t1.state, t1.value], ['fulfilled', 7], 'settles with the input value');
  eq(timer.active, 0, 'the timer is cleared when the input fulfils first');
  timer.advance(100);
  await flush();
  eq(t1.state, 'fulfilled', 'no change after the timer would have fired');

  const failing = deferred<number>();
  const boom = new Error('boom');
  const t2 = track(withTimeout(failing.promise, 100, timer));
  failing.reject(boom);
  await flush();
  assert(t2.state === 'rejected' && t2.error === boom, 'rejects with the input error');
  eq(timer.active, 0, 'the timer is cleared when the input rejects first');

  const slow = deferred<number>();
  const t3 = track(withTimeout(slow.promise, 50, timer));
  timer.advance(50);
  await flush();
  eq(t3.state, 'rejected', 'rejects when the time is up');
  assert(t3.error instanceof TimeoutError, 'the rejection is a TimeoutError');
  eq((t3.error as Error).message, 'timed out after 50 ms', 'timeout message');
  slow.reject(new Error('late'));
  await flush();
  assert(t3.error instanceof TimeoutError, 'a late settlement is ignored');
  eq(timer.active, 0, 'no timers left behind');
}
