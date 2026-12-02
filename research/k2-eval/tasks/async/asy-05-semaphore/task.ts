import { ctor, eq, flush } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-05-semaphore',
  title: 'Counting semaphore with direct hand-over',
  category: 'async',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['Semaphore'],
  signature: `export class Semaphore {
  constructor(permits: number);
  get available(): number;
  acquire(): Promise<void>;
  tryAcquire(): boolean;
  release(): void;
}`,
  prompt: `Implement a counting semaphore \`Semaphore\` for async code. \`new Semaphore(permits)\` starts
with \`permits\` free permits (an integer >= 0).

- \`available\` is the number of free permits.
- \`acquire()\`: if a permit is free and nobody is waiting, take it synchronously (so
  \`available\` drops before \`acquire\` returns) and return a fulfilled promise. Otherwise join
  the queue of waiters; the promise fulfils when a permit is handed to this caller.
- \`tryAcquire()\`: take a free permit synchronously and return \`true\` if one is free and nobody
  is waiting; otherwise return \`false\` and change nothing.
- \`release()\`: if anyone is waiting, hand the permit directly to the oldest waiter (first in,
  first out): \`available\` does not change, and the permit belongs to that waiter from this
  moment on, so no \`tryAcquire\` or \`acquire\` made before the waiter's promise callbacks run
  can take it. If nobody waits, \`available\` grows by one.`,
};

type SemaphoreLike = {
  readonly available: number;
  acquire(): Promise<void>;
  tryAcquire(): boolean;
  release(): void;
};
type SemaphoreCtor = new (permits: number) => SemaphoreLike;

export async function check(mod: CandidateModule): Promise<void> {
  const Semaphore = ctor<SemaphoreCtor>(mod, 'Semaphore');
  const s = new Semaphore(2);
  eq(s.available, 2, 'initial permits');
  void s.acquire();
  eq(s.available, 1, 'acquire takes a free permit synchronously');
  eq(s.tryAcquire(), true, 'tryAcquire takes the second permit');
  eq(s.available, 0, 'no permits left');
  eq(s.tryAcquire(), false, 'tryAcquire fails when none is free');

  const granted: string[] = [];
  for (const name of ['a', 'b', 'c']) {
    void s.acquire().then(() => {
      granted.push(name);
    });
  }
  await flush();
  eq(granted, [], 'waiters wait');

  s.release();
  eq(s.available, 0, 'release with waiters hands the permit over');
  eq(s.tryAcquire(), false, 'a handed-over permit cannot be taken by tryAcquire');
  await flush();
  eq(granted, ['a'], 'the oldest waiter gets it');

  s.release();
  s.release();
  eq(s.tryAcquire(), false, 'still nothing free while waiters were served');
  await flush();
  eq(granted, ['a', 'b', 'c'], 'FIFO order');
  eq(s.available, 0, 'all permits in use');

  s.release();
  eq(s.available, 1, 'release without waiters frees a permit');
  s.release();
  s.release();
  s.release();
  eq(s.available, 4, 'releases add up');

  const z = new Semaphore(0);
  const order: number[] = [];
  void z.acquire().then(() => order.push(1));
  z.release();
  void z.acquire().then(() => order.push(2));
  eq(z.available, 0, 'a newcomer queues behind the handed-over permit');
  await flush();
  eq(order, [1], 'only the first waiter runs');
  z.release();
  await flush();
  eq(order, [1, 2], 'second waiter after the next release');
}
