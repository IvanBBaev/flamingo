import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'col-10-lazy-windows',
  title: 'Lazy sliding windows over an iterable',
  category: 'collections',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['windowed'],
  signature:
    'export function windowed<T>(source: Iterable<T>, size: number, step: number): IterableIterator<T[]>;',
  prompt: `Implement \`windowed(source, size, step)\`, used to compute rolling statistics over a
possibly endless stream of sensor readings.

- Yield windows of exactly \`size\` consecutive items. The first window starts at item 0 and
  each next window starts \`step\` items after the previous one (\`step\` may be smaller than,
  equal to or larger than \`size\`; with a larger step the items in between are skipped).
  A trailing window with fewer than \`size\` items is never yielded.
- Each yielded window is a new array that the caller may modify without affecting later
  windows.
- Validation is eager: if \`size\` or \`step\` is not a positive integer, \`windowed\` itself
  throws a \`RangeError\` at call time, before any iteration.
- Laziness: the source is read only on demand. After the consumer has received \`k\` windows
  (k >= 1), exactly \`(k - 1) * step + size\` items have been read from the source.
- If the consumer stops early (for example \`break\` in a \`for...of\`), the source iterator's
  \`return()\` method is called.
- The result is an iterable iterator (it has \`next()\` and \`[Symbol.iterator]()\`).`,
};

type Windowed = <T>(source: Iterable<T>, size: number, step: number) => IterableIterator<T[]>;

function counting(limit: number): {
  source: Iterable<number>;
  log: { pulled: number; closed: boolean };
} {
  const log = { pulled: 0, closed: false };
  const source: Iterable<number> = {
    [Symbol.iterator](): Iterator<number> {
      let i = 0;
      return {
        next(): IteratorResult<number> {
          if (i >= limit) return { done: true, value: undefined };
          log.pulled += 1;
          i += 1;
          return { done: false, value: i - 1 };
        },
        return(): IteratorResult<number> {
          log.closed = true;
          return { done: true, value: undefined };
        },
      };
    },
  };
  return { source, log };
}

export function check(mod: CandidateModule): void {
  const windowed = fn<Windowed>(mod, 'windowed');
  const ten = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  eq([...windowed(ten, 3, 1)].length, 8, 'step 1 yields every full window');
  eq(
    [...windowed(ten, 4, 2)],
    [
      [0, 1, 2, 3],
      [2, 3, 4, 5],
      [4, 5, 6, 7],
      [6, 7, 8, 9],
    ],
    'overlapping windows',
  );
  eq(
    [...windowed(ten, 3, 3)],
    [
      [0, 1, 2],
      [3, 4, 5],
      [6, 7, 8],
    ],
    'tumbling windows drop the partial tail',
  );
  eq(
    [...windowed(ten, 2, 3)],
    [
      [0, 1],
      [3, 4],
      [6, 7],
    ],
    'gapped windows',
  );
  eq([...windowed([1, 2], 3, 1)], [], 'source shorter than size');
  eq(
    [...windowed(new Set(['a', 'b', 'c']), 2, 1)],
    [
      ['a', 'b'],
      ['b', 'c'],
    ],
    'any iterable',
  );

  for (const [size, step] of [
    [0, 1],
    [2, 0],
    [-1, 1],
    [2.5, 1],
    [2, Number.NaN],
    [Number.POSITIVE_INFINITY, 1],
  ] as const) {
    assert.throws(
      () => windowed(ten, size, step),
      RangeError,
      `eager RangeError for size=${size} step=${step}`,
    );
  }

  const fresh = windowed(ten, 3, 1);
  const first = fresh.next().value as number[];
  first[1] = -1;
  eq(fresh.next().value, [1, 2, 3], 'windows are independent arrays');
  assert.equal(typeof fresh[Symbol.iterator], 'function', 'result is iterable');

  const lazy = counting(Number.POSITIVE_INFINITY);
  const it = windowed(lazy.source, 3, 2);
  eq(lazy.log.pulled, 0, 'nothing read before the first next()');
  for (let k = 1; k <= 4; k += 1) {
    it.next();
    eq(lazy.log.pulled, (k - 1) * 2 + 3, `items read after ${k} windows (overlap)`);
  }
  const gapped = counting(Number.POSITIVE_INFINITY);
  const it2 = windowed(gapped.source, 2, 5);
  for (let k = 1; k <= 3; k += 1) {
    it2.next();
    eq(gapped.log.pulled, (k - 1) * 5 + 2, `items read after ${k} windows (gaps)`);
  }

  const early = counting(1000);
  let seen = 0;
  for (const window of windowed(early.source, 4, 1)) {
    seen += window.length;
    if (seen >= 8) break;
  }
  assert.ok(early.log.closed, 'source closed on early break');
  eq(early.log.pulled, 5, 'early break reads only what it needed');
}
