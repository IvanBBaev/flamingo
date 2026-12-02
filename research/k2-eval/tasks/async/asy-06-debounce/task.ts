import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';
import { FakeTimer, type Timer } from '../support.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-06-debounce',
  title: 'Trailing-edge debounce on an injected timer',
  category: 'async',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['debounce'],
  signature: `export type Timer = {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
};
export type Debounced<A extends unknown[]> = {
  call(...args: A): void;
  cancel(): void;
  flush(): void;
};
export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  waitMs: number,
  timer: Timer,
): Debounced<A>;`,
  prompt: `Implement \`debounce(fn, waitMs, timer)\`, a trailing-edge debounce. All timing goes through the
given \`timer\` (\`timer.setTimeout(callback, ms)\` returns an id, \`timer.clearTimeout(id)\`
cancels it); never use the global timers or read the clock.

- \`call(...args)\` does not run \`fn\`; it (re)starts a countdown of \`waitMs\`. When a countdown
  runs out without another \`call\` in between, \`fn\` runs once with the arguments of the most
  recent \`call\`.
- \`cancel()\` drops the pending run, if any; \`fn\` does not run for the calls made so far.
- \`flush()\` runs the pending run immediately (with the most recent arguments) and stops its
  countdown; it does nothing if no run is pending.
- After a run (or a cancel), the next \`call\` starts a fresh countdown.`,
};

type Debounced = { call(...args: unknown[]): void; cancel(): void; flush(): void };
type Debounce = (fn: (...args: unknown[]) => void, waitMs: number, timer: Timer) => Debounced;

export function check(mod: CandidateModule): void {
  const debounce = fn<Debounce>(mod, 'debounce');
  const timer = new FakeTimer();
  const runs: { at: number; args: unknown[] }[] = [];
  const d = debounce((...args) => runs.push({ at: timer.now, args }), 100, timer);

  d.call(1);
  timer.advance(50);
  d.call(2, 'x');
  timer.advance(60);
  eq(runs, [], 'a new call restarts the countdown');
  timer.advance(39);
  eq(runs, [], 'not before waitMs after the last call');
  timer.advance(1);
  eq(runs, [{ at: 150, args: [2, 'x'] }], 'runs once with the latest arguments');
  timer.advance(500);
  eq(runs.length, 1, 'no repeat run');

  d.call(3);
  timer.advance(99);
  d.cancel();
  timer.advance(200);
  eq(runs.length, 1, 'cancel drops the pending run');

  d.call(4);
  timer.advance(10);
  d.call(5);
  d.flush();
  eq(runs.at(-1), { at: 959, args: [5] }, 'flush runs the pending call now');
  timer.advance(200);
  eq(runs.length, 2, 'flush stops the countdown');
  d.flush();
  eq(runs.length, 2, 'flush with nothing pending does nothing');

  d.call(6);
  timer.advance(100);
  eq(runs.at(-1), { at: 1259, args: [6] }, 'fresh countdown after a flush');
  eq(timer.active, 0, 'no timers left behind');
}
