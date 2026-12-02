import { assert, ctor, eq, randInt, rng } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'ds-06-disjoint-sets',
  title: 'Disjoint sets with group sizes',
  category: 'data-structures',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['DisjointSets'],
  signature: `export class DisjointSets {
  constructor(n: number);
  get groups(): number;
  union(a: number, b: number): boolean;
  find(a: number): number;
  connected(a: number, b: number): boolean;
  sizeOf(a: number): number;
}`,
  prompt: `Implement the class \`DisjointSets\` over the elements \`0 .. n - 1\`, each starting in its
own group.

- \`union(a, b)\` merges the groups of \`a\` and \`b\`; it returns \`true\` if they were in
  different groups and \`false\` if they already shared one (then nothing changes).
- \`find(a)\` returns a representative element of \`a\`'s group: the same element for every
  member of the group, and itself a member of it.
- \`connected(a, b)\` tells whether \`a\` and \`b\` are in the same group.
- \`sizeOf(a)\` returns the number of elements in \`a\`'s group.
- \`groups\` is the current number of groups.
- Every method throws a \`RangeError\` for an element that is not an integer in \`0 .. n - 1\`.
- \`n\` can be 100 000 with as many operations; keep them near-constant time.`,
};

type Sets = {
  readonly groups: number;
  union(a: number, b: number): boolean;
  find(a: number): number;
  connected(a: number, b: number): boolean;
  sizeOf(a: number): number;
};

export function check(mod: CandidateModule): void {
  const DisjointSets = ctor<new (n: number) => Sets>(mod, 'DisjointSets');
  const s = new DisjointSets(6);
  eq([s.groups, s.sizeOf(3), s.connected(0, 1)], [6, 1, false], 'fresh');
  eq(
    [s.union(0, 1), s.union(1, 0), s.union(2, 3), s.union(3, 4)],
    [true, false, true, true],
    'unions',
  );
  eq([s.groups, s.sizeOf(4), s.sizeOf(0), s.sizeOf(5)], [3, 3, 2, 1], 'sizes');
  eq(s.union(1, 4), true, 'merge two groups');
  eq([s.groups, s.sizeOf(0), s.sizeOf(2), s.connected(0, 4)], [2, 5, 5, true], 'merged sizes');
  eq(s.find(0) === s.find(3) && s.find(3) === s.find(4), true, 'one representative');
  eq([0, 1, 2, 3, 4].includes(s.find(2)), true, 'representative is a member');
  for (const bad of [-1, 6, 1.5]) {
    try {
      s.find(bad);
      assert.fail(`find(${bad}) must throw`);
    } catch (error) {
      assert.ok(error instanceof RangeError, `find(${bad}) throws a RangeError`);
    }
  }

  const n = 2000;
  const next = rng(7);
  const subject = new DisjointSets(n);
  const label = Array.from({ length: n }, (_, i) => i);
  let groups = n;
  for (let step = 0; step < 3000; step += 1) {
    const a = randInt(next, 0, n - 1);
    const b = randInt(next, 0, n - 1);
    const la = label[a] ?? -1;
    const lb = label[b] ?? -1;
    const merges = la !== lb;
    if (merges) {
      for (let i = 0; i < n; i += 1) if (label[i] === lb) label[i] = la;
      groups -= 1;
    }
    eq(subject.union(a, b), merges, `union at step ${step}`);
    if (step % 100 === 0) {
      const c = randInt(next, 0, n - 1);
      const expected = label.filter((l) => l === label[c]).length;
      eq(subject.sizeOf(c), expected, `sizeOf at step ${step}`);
      eq(subject.groups, groups, `groups at step ${step}`);
    }
  }
}
