import { assert, eq, fn } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-02-retry-backoff',
  title: 'Retry with exponential backoff',
  category: 'async',
  difficulty: 'easy',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['retry'],
  signature: `export type RetryOptions = {
  attempts: number;
  baseDelayMs: number;
  sleep: (ms: number) => Promise<void>;
};
export function retry<T>(fn: (attempt: number) => Promise<T>, options: RetryOptions): Promise<T>;`,
  prompt: `Implement \`retry(fn, options)\`, which calls the async function \`fn\` until it fulfils or
the attempts run out.

- Attempts are numbered from 1; attempt \`n\` calls \`fn(n)\`. At most \`options.attempts\` attempts
  are made (an integer >= 1).
- When attempt \`n\` rejects and another attempt is allowed, wait by awaiting
  \`options.sleep(options.baseDelayMs * 2 ** (n - 1))\`, then make attempt \`n + 1\`. Use only
  \`options.sleep\` to wait, never timers.
- Fulfil with the value of the first attempt that fulfils.
- If every attempt rejects, reject with the error of the last attempt. Do not sleep after the
  last attempt.`,
};

type Options = { attempts: number; baseDelayMs: number; sleep: (ms: number) => Promise<void> };
type Retry = <T>(fn: (attempt: number) => Promise<T>, options: Options) => Promise<T>;

function recorder(attempts: number, baseDelayMs: number) {
  const delays: number[] = [];
  const options: Options = {
    attempts,
    baseDelayMs,
    sleep: (ms) => {
      delays.push(ms);
      return Promise.resolve();
    },
  };
  return { delays, options };
}

async function outcome(run: () => Promise<unknown>): Promise<{ value?: unknown; error?: unknown }> {
  try {
    return { value: await run() };
  } catch (error) {
    return { error };
  }
}

export async function check(mod: CandidateModule): Promise<void> {
  const retry = fn<Retry>(mod, 'retry');

  const a = recorder(5, 100);
  const calls: number[] = [];
  const ok = await outcome(() =>
    retry(async (attempt) => {
      calls.push(attempt);
      if (attempt < 3) throw new Error(`fail ${attempt}`);
      return `ok ${attempt}`;
    }, a.options),
  );
  eq(ok, { value: 'ok 3' }, 'fulfils with the first success');
  eq(calls, [1, 2, 3], 'attempts are numbered from 1');
  eq(a.delays, [100, 200], 'backoff doubles between attempts');

  const b = recorder(3, 50);
  const errors = [new Error('e1'), new Error('e2'), new Error('e3')];
  const failed = await outcome(() =>
    retry(async (attempt) => {
      throw errors[attempt - 1];
    }, b.options),
  );
  assert.equal(failed.error, errors[2], 'rejects with the last attempt error');
  eq(b.delays, [50, 100], 'no sleep after the last attempt');

  const c = recorder(1, 10);
  let single = 0;
  const once = await outcome(() =>
    retry(async () => {
      single += 1;
      throw new Error('only');
    }, c.options),
  );
  assert.ok(once.error instanceof Error, 'one attempt rejects');
  eq(single, 1, 'exactly one attempt');
  eq(c.delays, [], 'no sleep with a single attempt');

  const d = recorder(4, 7);
  const first = await outcome(() => retry(async () => 42, d.options));
  eq(first, { value: 42 }, 'immediate success');
  eq(d.delays, [], 'no sleep on immediate success');
}
