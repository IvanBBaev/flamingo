import { ctor, eq, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-02-deque',
  title: 'Growable double-ended queue',
  category: 'data-structures',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['Deque'],
  signature: `export class Deque<T> {
  constructor();
  get size(): number;
  pushFront(item: T): void;
  pushBack(item: T): void;
  popFront(): T | undefined;
  popBack(): T | undefined;
  peekFront(): T | undefined;
  peekBack(): T | undefined;
  toArray(): T[];
}`,
  prompt: `Implement the class \`Deque<T>\`, a double-ended queue without a size limit.

- \`pushFront(item)\` / \`pushBack(item)\` add an item at the front / back.
- \`popFront()\` / \`popBack()\` remove and return the front / back item, or return
  \`undefined\` and change nothing when the deque is empty.
- \`peekFront()\` / \`peekBack()\` return the front / back item without removing it, or
  \`undefined\` when empty.
- \`size\` is the number of items; \`toArray()\` returns the items from front to back as a new
  array.
- Any sequence of up to tens of thousands of operations must stay correct.`,
};

type DequeLike = {
  readonly size: number;
  pushFront(item: number): void;
  pushBack(item: number): void;
  popFront(): number | undefined;
  popBack(): number | undefined;
  peekFront(): number | undefined;
  peekBack(): number | undefined;
  toArray(): number[];
};

export function check(mod: CandidateModule): void {
  const Deque = ctor<new () => DequeLike>(mod, 'Deque');
  const d = new Deque();
  eq(
    [d.popFront(), d.popBack(), d.peekFront(), d.peekBack(), d.size],
    [undefined, undefined, undefined, undefined, 0],
    'empty deque',
  );
  d.pushBack(2);
  d.pushFront(1);
  d.pushBack(3);
  eq(d.toArray(), [1, 2, 3], 'mixed pushes');
  eq([d.peekFront(), d.peekBack(), d.size], [1, 3, 3], 'peeks');
  eq([d.popBack(), d.popFront(), d.popFront(), d.popFront()], [3, 1, 2, undefined], 'pops');
  eq(d.size, 0, 'size after draining');

  const next = rng(20261202);
  const model: number[] = [];
  const subject = new Deque();
  for (let step = 0; step < 20000; step += 1) {
    const op = randInt(next, 0, 5);
    const value = step;
    if (op === 0 || op === 4) {
      model.unshift(value);
      subject.pushFront(value);
    } else if (op === 1 || op === 5) {
      model.push(value);
      subject.pushBack(value);
    } else if (op === 2) {
      eq(subject.popFront(), model.shift(), `popFront at step ${step}`);
    } else {
      eq(subject.popBack(), model.pop(), `popBack at step ${step}`);
    }
    if (step % 997 === 0) eq(subject.toArray(), model, `contents at step ${step}`);
  }
  eq(subject.size, model.length, 'final size');
  eq(subject.toArray(), model, 'final contents');
  eq([subject.peekFront(), subject.peekBack()], [model[0], model.at(-1)], 'final peeks');
}
