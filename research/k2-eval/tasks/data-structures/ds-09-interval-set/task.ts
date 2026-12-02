import { ctor, eq, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-09-interval-set',
  title: 'Set of integers stored as merged half-open intervals',
  category: 'data-structures',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['IntervalSet'],
  signature: `export class IntervalSet {
  add(start: number, end: number): void;
  remove(start: number, end: number): void;
  has(x: number): boolean;
  toArray(): Array<[number, number]>;
  total(): number;
}`,
  prompt: `Implement the class \`IntervalSet\`, a set of integers stored as half-open intervals
\`[start, end)\` (the interval contains \`start\` but not \`end\`). It starts empty. All
arguments are safe integers; they may be negative and as large as 10^12, so do not store
the members one by one.

- \`add(start, end)\` adds every integer \`x\` with \`start <= x < end\`.
- \`remove(start, end)\` removes every integer \`x\` with \`start <= x < end\`; it may split
  a stored interval in two.
- A call with \`start >= end\` is an empty range and changes nothing.
- \`has(x)\` tells whether \`x\` is in the set.
- \`toArray()\` returns the set as \`[start, end]\` pairs in canonical form: sorted by
  \`start\`, no two pairs overlap or touch (\`[1, 3]\` and \`[3, 5]\` must be stored as
  \`[1, 5]\`), and every pair is non-empty. The returned array must be a fresh copy.
- \`total()\` returns how many integers the set contains.`,
};

type Set_ = {
  add(start: number, end: number): void;
  remove(start: number, end: number): void;
  has(x: number): boolean;
  toArray(): Array<[number, number]>;
  total(): number;
};

function canonical(bits: boolean[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= bits.length; i += 1) {
    const on = bits[i] === true;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      out.push([start, i]);
      start = -1;
    }
  }
  return out;
}

export function check(mod: CandidateModule): void {
  const IntervalSet = ctor<new () => Set_>(mod, 'IntervalSet');
  const s = new IntervalSet();
  s.add(1, 3);
  s.add(3, 5);
  eq(s.toArray(), [[1, 5]], 'touching intervals merge');
  s.add(8, 10);
  s.add(7, 7);
  eq(
    [s.toArray(), s.total()],
    [
      [
        [1, 5],
        [8, 10],
      ],
      6,
    ],
    'empty range ignored',
  );
  s.remove(2, 4);
  eq(
    s.toArray(),
    [
      [1, 2],
      [4, 5],
      [8, 10],
    ],
    'split',
  );
  eq(
    [s.has(1), s.has(2), s.has(4), s.has(5), s.has(9), s.has(10)],
    [true, false, true, false, true, false],
    'has',
  );
  s.add(0, 12);
  eq(s.toArray(), [[0, 12]], 'cover all');
  s.remove(-5, 0);
  s.remove(12, 20);
  s.remove(6, 3);
  eq(s.toArray(), [[0, 12]], 'removing outside or empty is a no-op');
  const copy = s.toArray();
  copy.push([50, 60]);
  eq(s.toArray(), [[0, 12]], 'toArray returns a copy');

  const big = new IntervalSet();
  big.add(-1e12, 1e12);
  big.remove(-10, 10);
  eq(
    [big.total(), big.has(-11), big.has(-10), big.has(10)],
    [2e12 - 20, true, false, true],
    'large',
  );
  eq(
    big.toArray(),
    [
      [-1e12, -10],
      [10, 1e12],
    ],
    'large intervals',
  );

  const next = rng(60);
  const subject = new IntervalSet();
  const bits: boolean[] = Array.from({ length: 60 }, () => false);
  for (let step = 0; step < 3000; step += 1) {
    const a = randInt(next, 0, 60);
    const b = randInt(next, 0, 60);
    const adding = randInt(next, 0, 2) > 0;
    if (adding) subject.add(a, b);
    else subject.remove(a, b);
    for (let i = a; i < b; i += 1) bits[i] = adding;
    if (step % 10 === 0) {
      eq(subject.toArray(), canonical(bits), `toArray at step ${step}`);
      eq(subject.total(), bits.filter(Boolean).length, `total at step ${step}`);
      const probe = randInt(next, -1, 60);
      eq(subject.has(probe), bits[probe] === true, `has(${probe}) at step ${step}`);
    }
  }
}
