import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-02-group-by',
  title: 'Group items into a Map by a computed key',
  category: 'collections',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['groupBy'],
  signature:
    'export function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T, index: number) => K): Map<K, T[]>;',
  prompt: `Implement \`groupBy(items, keyOf)\`, which groups the items of any iterable (arrays,
Sets, generators) by the key \`keyOf(item, index)\` returns; \`index\` counts from 0.

- Keys are compared the way \`Map\` compares keys (SameValueZero): the number \`1\` and the
  string \`'1'\` are different keys, and \`NaN\` matches \`NaN\`. Keys may be any value,
  including objects (compared by identity).
- The Map's keys are in order of first appearance; each group keeps the input order.
- An empty iterable gives an empty Map. Call \`keyOf\` exactly once per item.`,
};

type GroupBy = <T, K>(items: Iterable<T>, keyOf: (item: T, index: number) => K) => Map<K, T[]>;

export function check(mod: CandidateModule): void {
  const groupBy = fn<GroupBy>(mod, 'groupBy');
  const words = ['apple', 'avocado', 'banana', 'blueberry', 'cherry', 'apricot'];
  const byLetter = groupBy(words, (w) => w[0]);
  eq(
    [...byLetter],
    [
      ['a', ['apple', 'avocado', 'apricot']],
      ['b', ['banana', 'blueberry']],
      ['c', ['cherry']],
    ],
    'by first letter',
  );
  const mixed = groupBy([1, '1', 1, Number.NaN, Number.NaN, '1'], (v) => v);
  eq(
    [...mixed],
    [
      [1, [1, 1]],
      ['1', ['1', '1']],
      [Number.NaN, [Number.NaN, Number.NaN]],
    ],
    'SameValueZero keys',
  );
  function* gen(): Generator<number> {
    yield 10;
    yield 11;
    yield 12;
    yield 13;
  }
  const seen: number[] = [];
  const parity = groupBy(gen(), (n, i) => {
    seen.push(i);
    return n % 2 === 0 ? 'even' : 'odd';
  });
  eq(
    [...parity],
    [
      ['even', [10, 12]],
      ['odd', [11, 13]],
    ],
    'generator input',
  );
  eq(seen, [0, 1, 2, 3], 'index argument, one call per item');
  const k1 = { k: 1 };
  const k2 = { k: 1 };
  const byObj = groupBy(['x', 'y', 'z'], (_v, i) => (i === 1 ? k2 : k1));
  eq(byObj.get(k1), ['x', 'z'], 'object key identity');
  eq(byObj.get(k2), ['y'], 'distinct object key');
  eq(groupBy(new Set<number>(), (n) => n).size, 0, 'empty');
}
