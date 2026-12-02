import { EventEmitter } from 'node:events';
import { eq, flush, fn, throwsErr } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'io-06-collect-events',
  title: 'Collect the next N events from an emitter',
  category: 'node-io',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['collectEvents'],
  signature: `import type { EventEmitter } from 'node:events';
export function collectEvents(
  emitter: EventEmitter,
  event: string,
  count: number,
): Promise<unknown[]>;`,
  prompt: `Implement \`collectEvents(emitter, event, count)\` for a \`node:events\` \`EventEmitter\`.
\`event\` is never \`'error'\`.

- It returns a promise that resolves with an array holding the first argument of each of
  the next \`count\` emissions of \`event\` (only emissions after the call), in order. Further
  emissions are ignored.
- If the emitter emits \`'error'\` before \`count\` events have arrived, the promise rejects
  with the first argument of that \`'error'\` emission.
- If \`count\` is 0, the promise resolves with \`[]\` and no listener is ever added.
- If \`count\` is not a non-negative integer, the promise rejects with a \`RangeError\` (do
  not throw synchronously) and no listener is added.
- Once the promise has settled, every listener that \`collectEvents\` added must be gone, for
  \`event\` and for \`'error'\` alike. Listeners that others added must stay untouched.
- Several calls may be active on the same emitter at once; each behaves independently.`,
};

type Collect = (emitter: EventEmitter, event: string, count: number) => Promise<unknown[]>;

const counts = (e: EventEmitter): number[] => [e.listenerCount('tick'), e.listenerCount('error')];

export async function check(mod: CandidateModule): Promise<void> {
  const collectEvents = fn<Collect>(mod, 'collectEvents');

  const e = new EventEmitter();
  e.emit('tick', 'too early');
  let settled = false;
  const three = collectEvents(e, 'tick', 3).then((values) => {
    settled = true;
    return values;
  });
  e.emit('tick', 1, 'ignored second argument');
  e.emit('other', 'x');
  e.emit('tick', 2);
  await flush();
  eq(settled, false, 'still waiting after two of three events');
  e.emit('tick', 3);
  e.emit('tick', 4);
  eq(await three, [1, 2, 3], 'first three events');
  eq(counts(e), [0, 0], 'listeners removed after success');

  eq(await collectEvents(e, 'tick', 0), [], 'count 0');
  eq(counts(e), [0, 0], 'count 0 adds no listener');

  const failing = collectEvents(e, 'tick', 2);
  e.emit('tick', 'a');
  const boom = new Error('boom');
  e.emit('error', boom);
  await throwsErr(() => failing, 'rejects on error', /^boom$/);
  eq(counts(e), [0, 0], 'listeners removed after error');

  for (const bad of [-1, 1.5, Number.NaN]) {
    let syncThrow = false;
    let pending: Promise<unknown[]> | undefined;
    try {
      pending = collectEvents(e, 'tick', bad);
    } catch {
      syncThrow = true;
    }
    eq(syncThrow, false, `count ${bad} does not throw synchronously`);
    let rangeError = false;
    try {
      await pending;
    } catch (error) {
      rangeError = error instanceof RangeError;
    }
    eq(rangeError, true, `count ${bad} rejects with a RangeError`);
    eq(counts(e), [0, 0], `count ${bad} adds no listener`);
  }

  const own = (): void => undefined;
  const ownError = (): void => undefined;
  e.on('tick', own);
  e.on('error', ownError);
  const a = collectEvents(e, 'tick', 1);
  const b = collectEvents(e, 'tick', 2);
  e.emit('tick', 'x');
  e.emit('tick', 'y');
  eq([await a, await b], [['x'], ['x', 'y']], 'concurrent collectors');
  eq(counts(e), [1, 1], 'foreign listeners stay');
  eq(
    [e.listeners('tick')[0] === own, e.listeners('error')[0] === ownError],
    [true, true],
    'same listeners',
  );
}
