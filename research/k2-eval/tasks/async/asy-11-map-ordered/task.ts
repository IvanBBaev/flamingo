import { assert, deferred, eq, flush, fn } from '../../assert.ts';
import type { Deferred } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';
import { type Tracked, track } from '../support.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-11-map-ordered',
  title: 'Bounded concurrent map over an async iterable, in order',
  category: 'async',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['mapOrdered'],
  signature: `export function mapOrdered<T, R>(
  source: AsyncIterable<T>,
  concurrency: number,
  fn: (item: T) => Promise<R>,
): AsyncIterable<R>;`,
  prompt: `Implement \`mapOrdered(source, concurrency, fn)\`. It returns an async iterable of
\`fn(item)\` results for the items of \`source\`, with up to \`concurrency\` (an integer >= 1) calls
of \`fn\` running at once, yet results come out in source order. You may assume that \`source\`
and \`fn\` never throw or reject.

- Nothing is taken from \`source\` before the consumer first calls \`next()\` on the result.
- Items are taken from \`source\` in order and \`fn\` is called once per item, in that order, as
  soon as the item is taken.
- An item is "in progress" from the moment it is taken from \`source\` until its result has been
  handed to the consumer. At no time may more than \`concurrency\` items be in progress.
- Whenever the consumer is waiting for a result (a \`next()\` call is unanswered), the number of
  items in progress must reach \`concurrency\` or the number of items not yet handed to the
  consumer, whichever is smaller. A finished result that is not yet handed out still counts
  as in progress.
- The k-th result yielded is the result for the k-th item of \`source\`. After the last
  result, the iteration is done; an empty \`source\` gives an empty iteration.`,
};

type MapOrdered = (
  source: AsyncIterable<number>,
  concurrency: number,
  f: (item: number) => Promise<number>,
) => AsyncIterable<number>;

type Rig = {
  pulled: number;
  readonly started: number[];
  readonly gates: Map<number, Deferred<number>>;
};

function source(items: readonly number[], rig: Rig): AsyncIterable<number> {
  return {
    [Symbol.asyncIterator]() {
      let i = 0;
      return {
        next(): Promise<IteratorResult<number>> {
          rig.pulled += 1;
          const value = items[i];
          i += 1;
          return Promise.resolve(
            value === undefined ? { done: true, value: undefined } : { done: false, value },
          );
        },
      };
    },
  };
}

function rig(): Rig {
  return { pulled: 0, started: [], gates: new Map() };
}

function worker(r: Rig): (item: number) => Promise<number> {
  return (item) => {
    const gate = deferred<number>();
    r.started.push(item);
    r.gates.set(item, gate);
    return gate.promise;
  };
}

function finish(r: Rig, item: number): void {
  const gate = r.gates.get(item);
  assert(gate !== undefined, `item ${item} was started`);
  gate.resolve(item * 10);
}

function result(t: Tracked<IteratorResult<number>>): unknown {
  return t.state === 'fulfilled' ? t.value : t.state;
}

export async function check(mod: CandidateModule): Promise<void> {
  const mapOrdered = fn<MapOrdered>(mod, 'mapOrdered');

  const r = rig();
  const out = mapOrdered(source([0, 1, 2, 3, 4], r), 2, worker(r));
  await flush();
  eq(r.pulled, 0, 'nothing is taken before the first next()');
  const it = out[Symbol.asyncIterator]();
  const n1 = track(it.next());
  await flush();
  eq(r.started, [0, 1], 'fills up to the concurrency while the consumer waits');
  finish(r, 1);
  await flush();
  eq(result(n1), 'pending', 'a later item finishing first is held back');
  eq(r.started, [0, 1], 'a finished but unhanded result still counts as in progress');
  finish(r, 0);
  await flush();
  eq(result(n1), { done: false, value: 0 }, 'first result');
  const n2 = track(it.next());
  await flush();
  eq(result(n2), { done: false, value: 10 }, 'second result, already finished');
  assert(r.started.length - 2 <= 2, 'never more than the concurrency in progress');
  const n3 = track(it.next());
  await flush();
  eq(result(n3), 'pending', 'waiting for item 2');
  eq(r.started, [0, 1, 2, 3], 'refilled to the concurrency while waiting');
  finish(r, 3);
  finish(r, 2);
  await flush();
  eq(result(n3), { done: false, value: 20 }, 'third result');
  const n4 = track(it.next());
  await flush();
  eq(result(n4), { done: false, value: 30 }, 'fourth result');
  const n5 = track(it.next());
  await flush();
  eq(r.started, [0, 1, 2, 3, 4], 'the last item is running');
  eq(result(n5), 'pending', 'waiting for the last item');
  finish(r, 4);
  await flush();
  eq(result(n5), { done: false, value: 40 }, 'last result');
  const n6 = track(it.next());
  await flush();
  eq(n6.state === 'fulfilled' && n6.value?.done, true, 'done after the last result');

  const empty = rig();
  const e1 = track(mapOrdered(source([], empty), 3, worker(empty))[Symbol.asyncIterator]().next());
  await flush();
  eq(e1.state === 'fulfilled' && e1.value?.done, true, 'an empty source is done at once');
  eq(empty.started, [], 'fn is never called for an empty source');

  const one = rig();
  const seq = mapOrdered(source([7, 8], one), 1, worker(one))[Symbol.asyncIterator]();
  const s1 = track(seq.next());
  await flush();
  eq(one.started, [7], 'concurrency 1 runs one item');
  finish(one, 7);
  await flush();
  eq(result(s1), { done: false, value: 70 }, 'concurrency 1 first result');
  const s2 = track(seq.next());
  await flush();
  eq(one.started, [7, 8], 'concurrency 1 second item');
  finish(one, 8);
  await flush();
  eq(result(s2), { done: false, value: 80 }, 'concurrency 1 second result');
}
