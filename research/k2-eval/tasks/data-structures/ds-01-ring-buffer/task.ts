import { assert, ctor, eq, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-01-ring-buffer',
  title: 'Overwriting ring buffer',
  category: 'data-structures',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['RingBuffer'],
  signature: `export class RingBuffer<T> {
  constructor(capacity: number);
  readonly capacity: number;
  get size(): number;
  push(item: T): T | undefined;
  shift(): T | undefined;
  toArray(): T[];
}`,
  prompt: `Implement the class \`RingBuffer<T>\`, a fixed-capacity FIFO buffer that overwrites its
oldest item when full.

- \`new RingBuffer(capacity)\` throws a \`RangeError\` unless \`capacity\` is an integer >= 1.
- \`push(item)\` appends \`item\` as the newest item. If the buffer was already full, the oldest
  item is dropped and returned; otherwise \`push\` returns \`undefined\`.
- \`shift()\` removes and returns the oldest item, or \`undefined\` when the buffer is empty.
- \`size\` is the number of items held; \`capacity\` is the value given to the constructor.
- \`toArray()\` returns the held items from oldest to newest as a new array.`,
};

type Ring = {
  readonly capacity: number;
  readonly size: number;
  push(item: number): number | undefined;
  shift(): number | undefined;
  toArray(): number[];
};

export async function check(mod: CandidateModule): Promise<void> {
  const RingBuffer = ctor<new (capacity: number) => Ring>(mod, 'RingBuffer');
  await throwsErr(() => new RingBuffer(0), 'capacity 0');
  await throwsErr(() => new RingBuffer(2.5), 'fractional capacity');
  try {
    new RingBuffer(-1);
    assert.fail('capacity -1 must throw');
  } catch (error) {
    assert.ok(error instanceof RangeError, 'a RangeError');
  }
  const ring = new RingBuffer(3);
  eq(ring.capacity, 3, 'capacity');
  eq(ring.shift(), undefined, 'shift on empty');
  eq([ring.push(1), ring.push(2), ring.push(3)], [undefined, undefined, undefined], 'fill');
  eq(ring.push(4), 1, 'overwrite returns the oldest');
  eq(ring.toArray(), [2, 3, 4], 'order after one wrap');
  eq(ring.size, 3, 'size when full');
  eq(ring.shift(), 2, 'shift oldest');
  eq(ring.toArray(), [3, 4], 'after shift');
  eq([ring.push(5), ring.push(6)], [undefined, 3], 'refill and wrap again');
  eq(ring.toArray(), [4, 5, 6], 'order after second wrap');
  eq([ring.shift(), ring.shift(), ring.shift(), ring.shift()], [4, 5, 6, undefined], 'drain');
  eq(ring.size, 0, 'size when empty');
  for (let i = 10; i < 20; i += 1) ring.push(i);
  eq(ring.toArray(), [17, 18, 19], 'many wraps');
  const one = new RingBuffer(1);
  eq([one.push(7), one.push(8), one.toArray()], [undefined, 7, [8]], 'capacity one');
}
