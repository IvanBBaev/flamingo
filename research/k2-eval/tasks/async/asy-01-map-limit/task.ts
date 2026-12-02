import { assert, deferred, eq, flush, fn, type Deferred } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';
import { track } from '../support.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-01-map-limit',
  title: 'Map with a concurrency limit',
  category: 'async',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['mapLimit'],
  signature: `export function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]>;`,
  prompt: `Implement \`mapLimit(items, limit, fn)\`, which calls the async function \`fn\` on every item
with at most \`limit\` calls pending at any time.

- Calls start in input order (\`fn(items[0], 0)\`, then \`fn(items[1], 1)\`, ...). Start the first
  \`min(limit, items.length)\` calls right away; each time a call fulfils, start the next item.
- Never have more than \`limit\` calls pending at once.
- The returned promise fulfils with the results in input order (result \`i\` belongs to
  \`items[i]\`), whatever order the calls finish in.
- If a call rejects, the returned promise rejects with that error and no further calls are
  started; results of calls still pending are ignored.
- An empty \`items\` array fulfils with \`[]\` without calling \`fn\`. \`limit\` is an integer >= 1.`,
};

type MapLimit = (
  items: readonly number[],
  limit: number,
  fn: (item: number, index: number) => Promise<string>,
) => Promise<string[]>;

function harness() {
  const started: number[] = [];
  const gates = new Map<number, Deferred<string>>();
  let pending = 0;
  let maxPending = 0;
  const work = (item: number, index: number): Promise<string> => {
    assert.equal(item, index * 10, 'fn receives (items[i], i)');
    started.push(index);
    pending += 1;
    maxPending = Math.max(maxPending, pending);
    const gate = deferred<string>();
    gates.set(index, gate);
    return gate.promise.finally(() => {
      pending -= 1;
    });
  };
  const gate = (index: number): Deferred<string> => {
    const found = gates.get(index);
    assert.ok(found !== undefined, `item ${index} should have started`);
    return found;
  };
  return { started, work, gate, maxPending: () => maxPending };
}

export async function check(mod: CandidateModule): Promise<void> {
  const mapLimit = fn<MapLimit>(mod, 'mapLimit');
  const items = [0, 10, 20, 30, 40, 50];

  const a = harness();
  const all = track(mapLimit(items, 2, a.work));
  await flush();
  eq(a.started, [0, 1], 'starts exactly `limit` calls first');
  a.gate(1).resolve('r1');
  await flush();
  eq(a.started, [0, 1, 2], 'a finished call frees one slot');
  a.gate(2).resolve('r2');
  await flush();
  eq(a.started, [0, 1, 2, 3], 'next item starts in input order');
  a.gate(3).resolve('r3');
  a.gate(0).resolve('r0');
  await flush();
  eq(a.started, [0, 1, 2, 3, 4, 5], 'all items started');
  a.gate(5).resolve('r5');
  await flush();
  eq(all.state, 'pending', 'not done while item 4 is pending');
  a.gate(4).resolve('r4');
  await flush();
  eq(all.state, 'fulfilled', 'fulfils when every call fulfilled');
  eq(all.value, ['r0', 'r1', 'r2', 'r3', 'r4', 'r5'], 'results are in input order');
  eq(a.maxPending(), 2, 'never more than `limit` pending');

  const b = harness();
  const wide = track(mapLimit([0, 10], 5, b.work));
  await flush();
  eq(b.started, [0, 1], 'limit above the item count starts everything');
  b.gate(1).resolve('y');
  b.gate(0).resolve('x');
  await flush();
  eq(wide.value, ['x', 'y'], 'small batch in input order');

  const c = harness();
  const failing = track(mapLimit([0, 10, 20, 30], 2, c.work));
  await flush();
  const boom = new Error('boom');
  c.gate(0).reject(boom);
  await flush();
  eq(failing.state, 'rejected', 'rejects as soon as a call rejects');
  assert.equal(failing.error, boom, 'rejects with the same error');
  c.gate(1).resolve('late');
  await flush();
  eq(c.started, [0, 1], 'no call starts after a rejection');

  const empty = track(mapLimit([], 3, a.work));
  await flush();
  eq(empty.value, [], 'empty input');
}
