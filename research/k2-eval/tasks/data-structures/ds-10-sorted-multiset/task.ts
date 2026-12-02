import { ctor, eq, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-10-sorted-multiset',
  title: 'Sorted multiset with rank and range queries',
  category: 'data-structures',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['SortedMultiset'],
  signature: `export class SortedMultiset {
  add(x: number): void;
  remove(x: number): boolean;
  count(x: number): number;
  rank(x: number): number;
  at(k: number): number | undefined;
  countRange(lo: number, hi: number): number;
  next(x: number): number | undefined;
  prev(x: number): number | undefined;
  get size(): number;
  toArray(): number[];
}`,
  prompt: `Implement the class \`SortedMultiset\`, a collection of finite numbers kept in ascending
order in which a value may occur several times. It starts empty. Up to 20 000 elements and
operations may be used; binary search over a sorted array is fast enough.

- \`add(x)\` adds one occurrence of \`x\`.
- \`remove(x)\` removes one occurrence of \`x\` and returns \`true\`, or returns \`false\` if
  \`x\` is not present.
- \`count(x)\` returns how many times \`x\` occurs.
- \`rank(x)\` returns the number of elements strictly less than \`x\` (\`x\` need not be
  present).
- \`at(k)\` returns the element at 0-based position \`k\` of the ascending order, or
  \`undefined\` if \`k\` is not an integer with \`0 <= k < size\`.
- \`countRange(lo, hi)\` returns the number of elements \`e\` with \`lo <= e < hi\` (0 when
  \`lo >= hi\`).
- \`next(x)\` returns the smallest element strictly greater than \`x\`, and \`prev(x)\` the
  largest element strictly less than \`x\`; each returns \`undefined\` if there is none.
- \`size\` is the number of elements, counting repeats; \`toArray()\` returns all elements
  in ascending order, repeats included, as a fresh array.`,
};

type Multiset = {
  add(x: number): void;
  remove(x: number): boolean;
  count(x: number): number;
  rank(x: number): number;
  at(k: number): number | undefined;
  countRange(lo: number, hi: number): number;
  next(x: number): number | undefined;
  prev(x: number): number | undefined;
  readonly size: number;
  toArray(): number[];
};

export function check(mod: CandidateModule): void {
  const SortedMultiset = ctor<new () => Multiset>(mod, 'SortedMultiset');
  const m = new SortedMultiset();
  for (const x of [5, 1, 5, 3, 5, -2]) m.add(x);
  eq([m.toArray(), m.size], [[-2, 1, 3, 5, 5, 5], 6], 'sorted with repeats');
  eq(
    [m.count(5), m.count(4), m.rank(5), m.rank(6), m.rank(-9), m.rank(3)],
    [3, 0, 3, 6, 0, 2],
    'rank',
  );
  eq(
    [m.at(0), m.at(5), m.at(6), m.at(-1), m.at(1.5)],
    [-2, 5, undefined, undefined, undefined],
    'at',
  );
  eq(
    [m.countRange(1, 5), m.countRange(1, 6), m.countRange(5, 5), m.countRange(9, 0)],
    [2, 5, 0, 0],
    'range',
  );
  eq(
    [m.next(3), m.next(5), m.next(-5), m.prev(5), m.prev(-2), m.prev(100)],
    [5, undefined, -2, 3, undefined, 5],
    'next/prev',
  );
  eq([m.remove(5), m.remove(4), m.count(5), m.size], [true, false, 2, 5], 'remove one occurrence');
  const copy = m.toArray();
  copy.push(99);
  eq(m.size, 5, 'toArray returns a copy');

  const next = rng(1010);
  const subject = new SortedMultiset();
  const model: number[] = [];
  const sorted = (): number[] => [...model].sort((a, b) => a - b);
  for (let step = 0; step < 5000; step += 1) {
    const op = randInt(next, 0, 11);
    const x = randInt(next, -20, 20) / 2;
    if (op < 4) {
      subject.add(x);
      model.push(x);
    } else if (op < 6) {
      const i = model.indexOf(x);
      if (i >= 0) model.splice(i, 1);
      eq(subject.remove(x), i >= 0, `remove ${x} at step ${step}`);
    } else if (op === 6) {
      eq(subject.rank(x), model.filter((e) => e < x).length, `rank ${x} at step ${step}`);
    } else if (op === 7) {
      const k = randInt(next, -1, model.length);
      eq(subject.at(k), sorted()[k], `at ${k} at step ${step}`);
    } else if (op === 8) {
      const hi = x + randInt(next, -2, 8);
      const expected = model.filter((e) => x <= e && e < hi).length;
      eq(subject.countRange(x, hi), expected, `countRange ${x},${hi} at step ${step}`);
    } else if (op === 9) {
      const above = sorted().filter((e) => e > x);
      const below = sorted().filter((e) => e < x);
      eq(
        [subject.next(x), subject.prev(x)],
        [above[0], below[below.length - 1]],
        `next/prev ${x} at step ${step}`,
      );
    } else if (op === 10) {
      eq(subject.count(x), model.filter((e) => e === x).length, `count ${x} at step ${step}`);
    } else {
      eq([subject.size, subject.toArray()], [model.length, sorted()], `contents at step ${step}`);
    }
  }
}
