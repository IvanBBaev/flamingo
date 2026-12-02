import { deferred, eq, flush, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';
import { track } from '../support.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-03-settle-all',
  title: 'Settle every task with a status',
  category: 'async',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['settle'],
  signature: `export type Settled<T> = { status: 'ok'; value: T } | { status: 'error'; error: unknown };
export function settle<T>(tasks: readonly (() => T | Promise<T>)[]): Promise<Settled<T>[]>;`,
  prompt: `Implement \`settle(tasks)\`. Each task is a function that returns a value or a promise.

- Call every task synchronously, in order, before \`settle\` returns, so all of them run
  concurrently; do not wait for one task before calling the next.
- The returned promise never rejects. It fulfils, once every task has settled, with one entry
  per task in input order: \`{ status: 'ok', value }\` for a task whose result fulfilled (or that
  returned a plain value), \`{ status: 'error', error }\` for a task whose promise rejected or
  that threw synchronously. \`error\` is the thrown or rejection value itself.
- An empty list fulfils with \`[]\`.`,
};

type Settled = { status: 'ok'; value: unknown } | { status: 'error'; error: unknown };
type Settle = (tasks: readonly (() => unknown)[]) => Promise<Settled[]>;

export async function check(mod: CandidateModule): Promise<void> {
  const settle = fn<Settle>(mod, 'settle');

  const log: number[] = [];
  const first = deferred<string>();
  const second = deferred<string>();
  const thrown = new Error('sync');
  const rejected = new Error('async');
  const result = track(
    settle([
      () => {
        log.push(0);
        return first.promise;
      },
      () => {
        log.push(1);
        return second.promise;
      },
      () => {
        log.push(2);
        throw thrown;
      },
      () => {
        log.push(3);
        return 7;
      },
      () => {
        log.push(4);
        return Promise.reject(rejected);
      },
    ]),
  );
  eq(log, [0, 1, 2, 3, 4], 'every task is called before settle returns');
  await flush();
  eq(result.state, 'pending', 'waits for pending tasks');
  second.resolve('b');
  await flush();
  eq(result.state, 'pending', 'still waits for the first task');
  first.resolve('a');
  await flush();
  eq(result.state, 'fulfilled', 'fulfils once all settled');
  eq(
    result.value,
    [
      { status: 'ok', value: 'a' },
      { status: 'ok', value: 'b' },
      { status: 'error', error: thrown },
      { status: 'ok', value: 7 },
      { status: 'error', error: rejected },
    ],
    'entries in input order',
  );

  const empty = track(settle([]));
  await flush();
  eq(empty.value, [], 'empty list');
}
