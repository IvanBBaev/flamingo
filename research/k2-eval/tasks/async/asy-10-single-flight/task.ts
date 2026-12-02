import { assert, deferred, eq, flush, fn } from '../../assert.ts';
import type { Deferred } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';
import { track } from '../support.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-10-single-flight',
  title: 'Share one in-flight call per key',
  category: 'async',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['singleFlight'],
  signature: `export function singleFlight<K, V>(fn: (key: K) => Promise<V>): (key: K) => Promise<V>;`,
  prompt: `Implement \`singleFlight(fn)\`. It returns a function \`get(key)\` that collapses concurrent
calls for the same key into one call of \`fn\`. \`fn\` always returns a promise and never throws.

- If no call of \`fn\` for \`key\` is in flight, \`get(key)\` calls \`fn(key)\` before returning and
  returns a promise that settles like the promise \`fn\` returned.
- While that call is in flight (its promise has not settled), further \`get(key)\` calls do not
  call \`fn\`; they return promises that settle with the same value or the same error.
- Keys are compared with \`===\` semantics (as \`Map\` keys); different keys never share a call.
- Once the in-flight promise settles, whether it fulfils or rejects, the next \`get(key)\`
  calls \`fn(key)\` again.`,
};

type SingleFlight = (f: (key: string) => Promise<unknown>) => (key: string) => Promise<unknown>;

export async function check(mod: CandidateModule): Promise<void> {
  const singleFlight = fn<SingleFlight>(mod, 'singleFlight');
  const calls: { key: string; gate: Deferred<unknown> }[] = [];
  const get = singleFlight((key) => {
    const gate = deferred<unknown>();
    calls.push({ key, gate });
    return gate.promise;
  });
  const callAt = (i: number): Deferred<unknown> => {
    const c = calls[i];
    assert(c !== undefined, `call ${i} happened`);
    return c.gate;
  };

  const a1 = track(get('a'));
  eq(calls.length, 1, 'the first call invokes fn synchronously');
  const a2 = track(get('a'));
  const b1 = track(get('b'));
  eq(
    calls.map((c) => c.key),
    ['a', 'b'],
    'a second call for the same key shares the flight; another key gets its own',
  );
  callAt(1).resolve('B');
  await flush();
  eq([a1.state, a2.state, b1.value], ['pending', 'pending', 'B'], 'keys settle independently');
  callAt(0).resolve('A');
  await flush();
  eq([a1.value, a2.value], ['A', 'A'], 'shared callers get the same value');

  const a3 = track(get('a'));
  eq(calls.length, 3, 'a new call after fulfilment invokes fn again');
  callAt(2).resolve('A2');
  await flush();
  eq(a3.value, 'A2', 'fresh value');

  const boom = new Error('boom');
  const c1 = track(get('c'));
  const c2 = track(get('c'));
  eq(calls.length, 4, 'shared failing flight');
  callAt(3).reject(boom);
  await flush();
  assert(c1.error === boom && c2.error === boom, 'shared callers get the same error');
  const c3 = track(get('c'));
  eq(calls.length, 5, 'a new call after a rejection invokes fn again');
  callAt(4).resolve('C');
  await flush();
  eq([c3.state, c3.value], ['fulfilled', 'C'], 'the retry is not the cached failure');
}
