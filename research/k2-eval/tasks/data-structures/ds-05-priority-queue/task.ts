import { ctor, eq, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-05-priority-queue',
  title: 'Stable min-priority queue',
  category: 'data-structures',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['PriorityQueue'],
  signature: `export class PriorityQueue<T> {
  constructor();
  get size(): number;
  push(item: T, priority: number): void;
  pop(): T | undefined;
  peek(): T | undefined;
}`,
  prompt: `Implement the class \`PriorityQueue<T>\`, a min-priority queue.

- \`push(item, priority)\` adds an item with a numeric priority (any finite number).
- \`pop()\` removes and returns the item with the **lowest** priority; \`peek()\` returns it
  without removing it. Both return \`undefined\` when the queue is empty.
- Ties are first-in, first-out: among items with equal priority, the one pushed earliest
  comes out first. This holds for any interleaving of pushes and pops.
- \`size\` is the number of items.
- It must handle tens of thousands of operations quickly (each push and pop in O(log n)).`,
};

type Queue = {
  readonly size: number;
  push(item: string, priority: number): void;
  pop(): string | undefined;
  peek(): string | undefined;
};

export function check(mod: CandidateModule): void {
  const PriorityQueue = ctor<new () => Queue>(mod, 'PriorityQueue');
  const q = new PriorityQueue();
  eq([q.pop(), q.peek(), q.size], [undefined, undefined, 0], 'empty queue');
  q.push('c', 3);
  q.push('a1', 1);
  q.push('b', 2);
  q.push('a2', 1);
  q.push('neg', -0.5);
  eq([q.peek(), q.size], ['neg', 5], 'peek');
  eq(
    [q.pop(), q.pop(), q.pop(), q.pop(), q.pop(), q.pop()],
    ['neg', 'a1', 'a2', 'b', 'c', undefined],
    'order with a tie',
  );

  const next = rng(99);
  const subject = new PriorityQueue();
  const model: { item: string; priority: number; seq: number }[] = [];
  let seq = 0;
  for (let step = 0; step < 6000; step += 1) {
    if (randInt(next, 0, 2) !== 0 || model.length === 0) {
      const priority = randInt(next, 0, 4);
      const item = `i${step}`;
      subject.push(item, priority);
      model.push({ item, priority, seq });
      seq += 1;
    } else {
      let best = 0;
      for (let i = 1; i < model.length; i += 1) {
        const a = model[i];
        const b = model[best];
        if (
          a !== undefined &&
          b !== undefined &&
          (a.priority < b.priority || (a.priority === b.priority && a.seq < b.seq))
        )
          best = i;
      }
      const [expected] = model.splice(best, 1);
      eq(subject.pop(), expected?.item, `pop at step ${step}`);
    }
  }
  eq(subject.size, model.length, 'final size');
  const big = new PriorityQueue();
  for (let i = 0; i < 50000; i += 1) big.push(`x${i}`, (i * 7919) % 10);
  let last = '';
  for (let i = 0; i < 5000; i += 1) last = big.pop() ?? '';
  eq(last, 'x49990', 'the 5000th of 50 000 is the last item with priority 0');
}
