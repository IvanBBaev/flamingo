import { assert, deferred, eq, flush, fn } from '../../assert.ts';
import type { Deferred } from '../../assert.ts';
import type { CandidateModule, ModuleTaskDef } from '../../types.ts';
import { track } from '../support.ts';

export const spec: ModuleTaskDef = {
  id: 'asy-09-run-steps',
  title: 'Sequential steps that stop on abort',
  category: 'async',
  difficulty: 'medium',
  kind: 'module',
  timeLimitMs: 5000,
  entry: ['runSteps'],
  signature: `export function runSteps<T>(
  steps: readonly ((signal: AbortSignal) => Promise<T>)[],
  signal: AbortSignal,
): Promise<T[]>;`,
  prompt: `Implement \`runSteps(steps, signal)\`, which runs async steps one after another and can be
cancelled through an \`AbortSignal\`.

- Each step is called with \`signal\`. A step is called only after the previous step's promise
  fulfilled; the result is the array of all step values in order (\`[]\` for no steps).
- If \`signal\` is already aborted when \`runSteps\` is called, the returned promise rejects with
  \`signal.reason\` and no step is called (this holds for an empty list too).
- If \`signal\` is aborted while a step is running, the returned promise rejects with
  \`signal.reason\` right away, without waiting for that step; no further step is called, and
  whatever that step later fulfils or rejects with is ignored.
- If a step rejects, the returned promise rejects with that error and no further step is called.`,
};

type RunSteps = (
  steps: readonly ((signal: AbortSignal) => Promise<unknown>)[],
  signal: AbortSignal,
) => Promise<unknown[]>;

type Harness = {
  readonly steps: ((signal: AbortSignal) => Promise<unknown>)[];
  readonly gates: Deferred<unknown>[];
  readonly seen: AbortSignal[];
};

function makeSteps(count: number): Harness {
  const gates = Array.from({ length: count }, () => deferred<unknown>());
  const seen: AbortSignal[] = [];
  const steps = gates.map((gate) => (signal: AbortSignal) => {
    seen.push(signal);
    return gate.promise;
  });
  return { steps, gates, seen };
}

function gate(h: Harness, index: number): Deferred<unknown> {
  const g = h.gates[index];
  assert(g !== undefined, `gate ${index} exists`);
  return g;
}

export async function check(mod: CandidateModule): Promise<void> {
  const runSteps = fn<RunSteps>(mod, 'runSteps');

  const okCtl = new AbortController();
  const ok = makeSteps(3);
  const t1 = track(runSteps(ok.steps, okCtl.signal));
  await flush();
  eq(ok.seen.length, 1, 'only the first step starts');
  gate(ok, 0).resolve('a');
  await flush();
  eq(ok.seen.length, 2, 'the second step starts after the first fulfils');
  gate(ok, 1).resolve('b');
  await flush();
  gate(ok, 2).resolve('c');
  await flush();
  eq([t1.state, t1.value], ['fulfilled', ['a', 'b', 'c']], 'all values in order');
  assert(
    ok.seen.every((s) => s === okCtl.signal),
    'every step receives the signal',
  );

  const none = track(runSteps([], new AbortController().signal));
  await flush();
  eq([none.state, none.value], ['fulfilled', []], 'no steps gives []');

  const preCtl = new AbortController();
  const preReason = new Error('cancelled early');
  preCtl.abort(preReason);
  const pre = makeSteps(2);
  const t2 = track(runSteps(pre.steps, preCtl.signal));
  const t2empty = track(runSteps([], preCtl.signal));
  await flush();
  assert(t2.state === 'rejected' && t2.error === preReason, 'pre-aborted rejects with the reason');
  assert(t2empty.state === 'rejected' && t2empty.error === preReason, 'pre-aborted empty list');
  eq(pre.seen.length, 0, 'no step is called when pre-aborted');

  const midCtl = new AbortController();
  const midReason = new Error('cancelled midway');
  const mid = makeSteps(3);
  const t3 = track(runSteps(mid.steps, midCtl.signal));
  await flush();
  gate(mid, 0).resolve('a');
  await flush();
  eq(mid.seen.length, 2, 'second step running');
  midCtl.abort(midReason);
  await flush();
  assert(t3.state === 'rejected', 'rejects right away when aborted during a step');
  assert(t3.error === midReason, 'rejects with the abort reason');
  gate(mid, 1).resolve('b');
  await flush();
  eq(mid.seen.length, 2, 'no step after the abort');
  assert(t3.error === midReason, 'the late step result is ignored');

  const errCtl = new AbortController();
  const failure = new Error('step failed');
  const bad = makeSteps(2);
  const t4 = track(runSteps(bad.steps, errCtl.signal));
  await flush();
  gate(bad, 0).reject(failure);
  await flush();
  assert(t4.state === 'rejected' && t4.error === failure, 'rejects with the step error');
  eq(bad.seen.length, 1, 'no step after a failure');
}
