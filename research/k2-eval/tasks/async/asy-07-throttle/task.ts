import { eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';
import { FakeTimer, type Timer } from '../support.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-07-throttle',
  title: 'Leading-and-trailing throttle on an injected timer',
  category: 'async',
  difficulty: 'hard',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['throttle'],
  signature: `export type Timer = {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
};
export function throttle<A extends unknown[]>(
  fn: (...args: A) => void,
  intervalMs: number,
  timer: Timer,
): (...args: A) => void;`,
  prompt: `Implement \`throttle(fn, intervalMs, timer)\`. It returns a function \`throttled(...args)\` that
runs \`fn\` at most once per interval. All timing goes through the given \`timer\`
(\`timer.setTimeout(callback, ms)\` returns an id, \`timer.clearTimeout(id)\` cancels it); never
use the global timers or read the clock.

The throttle is either idle or inside an interval of \`intervalMs\`:
- A call while idle runs \`fn\` immediately with its arguments and starts an interval.
- A call inside an interval does not run \`fn\`; it only remembers its arguments (a later call
  in the same interval replaces them).
- When an interval ends and arguments were remembered during it, \`fn\` runs with the remembered
  arguments and a new interval starts right away. When an interval ends and nothing was
  remembered, the throttle becomes idle.

Example with \`intervalMs = 100\`: calls with \`'a'\` at 0, \`'b'\` at 30, \`'c'\` at 60, \`'d'\` at
120, \`'e'\` at 350 and \`'f'\` at 360 run \`fn\` with \`'a'\` at 0, \`'c'\` at 100, \`'d'\` at 200,
\`'e'\` at 350 and \`'f'\` at 450.`,
};

type Throttle = (
  fn: (...args: unknown[]) => void,
  intervalMs: number,
  timer: Timer,
) => (...args: unknown[]) => void;

export function check(mod: CandidateModule): void {
  const throttle = fn<Throttle>(mod, 'throttle');

  const timer = new FakeTimer();
  const runs: unknown[][] = [];
  const t = throttle((...args) => runs.push([timer.now, ...args]), 100, timer);
  const at = (time: number, ...args: unknown[]): void => {
    timer.advance(time - timer.now);
    t(...args);
  };
  at(0, 'a');
  eq(runs, [[0, 'a']], 'an idle call runs immediately');
  at(30, 'b');
  at(60, 'c', 2);
  eq(runs.length, 1, 'calls inside the interval wait');
  at(120, 'd');
  at(350, 'e');
  at(360, 'f');
  timer.advance(1000);
  eq(
    runs,
    [
      [0, 'a'],
      [100, 'c', 2],
      [200, 'd'],
      [350, 'e'],
      [450, 'f'],
    ],
    'the example schedule',
  );
  eq(timer.active, 0, 'idle at the end, no timers left');

  const timer2 = new FakeTimer();
  const runs2: unknown[][] = [];
  const t2 = throttle((...args) => runs2.push([timer2.now, ...args]), 50, timer2);
  t2(1);
  timer2.advance(50);
  t2(2);
  timer2.advance(10);
  t2(3);
  timer2.advance(200);
  eq(
    runs2,
    [
      [0, 1],
      [50, 2],
      [100, 3],
    ],
    'an interval that ends with nothing remembered goes idle',
  );
}
