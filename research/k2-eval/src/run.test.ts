// End-to-end without a model: a small subset of the real task set goes through two scripted
// arms (every task answered with its shipped reference solution vs its broken one), through
// extractCode / toToolCalls, the real hidden tests and the results files, and comes out as the
// expected 2x2 tables. Plus resume after an interrupt and the no-answer policy.
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTask, type TaskSpec } from '../tasks/index.ts';
import { solutionAnswerer, type Answerer } from './answerers.ts';
import type { Arm } from './arms.ts';
import { compareArms, k2Verdict } from './compare.ts';
import { runArm, type RunArmSummary } from './run.ts';
import { readArmResult, type ArmResult } from './store.ts';

// The hook and one test run real hidden-test child processes and name their own limits.
// On a host whose load is above its core count those limits are six times wider; on a quiet
// host they are unchanged.
const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

const CODING = ['str-02-slugify', 'col-01-chunk', 'num-02-ordinal', 'obj-01-get-path'];
const TOOLS = ['tc-01-read-file', 'tc-05-no-tool-needed'];
const SUBSET: readonly TaskSpec[] = [...CODING, ...TOOLS].map(getTask);

const REF: Arm = { label: 'A-ref', role: 'candidate', budgetGb: 8, model: 'reference' };
const BROKEN: Arm = { label: 'B-broken', role: 'margin-reference', budgetGb: 8, model: 'broken' };

/** A clock that advances `step` ms per reading, so each answer takes exactly `step` ms. */
function steppingClock(step: number): () => number {
  let time = 0;
  return () => (time += step);
}

let dir: string;
let ref: RunArmSummary;
let broken: RunArmSummary;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'k2-run-'));
  ref = await runArm({
    arm: REF,
    resultsDir: dir,
    tasks: SUBSET,
    answer: solutionAnswerer(() => 'reference'),
    now: steppingClock(100),
  });
  broken = await runArm({
    arm: BROKEN,
    resultsDir: dir,
    tasks: SUBSET,
    answer: solutionAnswerer(() => 'broken'),
    now: steppingClock(300),
  });
}, within(30_000));

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('runArm with scripted arms', () => {
  it('scores every reference answer as pass and every broken answer as fail', () => {
    expect(ref.ran).toBe(SUBSET.length);
    expect(ref.stopped).toBe(false);
    expect(ref.result.records.map((r) => [r.taskId, r.outcome])).toEqual(
      SUBSET.map((task) => [task.id, 'pass']),
    );
    expect(broken.result.records.every((r) => !r.passed && r.outcome !== 'pass')).toBe(true);
    expect(ref.result.records.every((r) => r.answerMs === 100 && r.testMs > 0)).toBe(true);
    expect(broken.result.records.every((r) => r.answerMs === 300)).toBe(true);
  });

  it('gives the expected 2x2 tables: reference vs broken is all b', () => {
    const comparison = compareArms(ref.result, broken.result, SUBSET);
    expect(comparison.coding.table).toEqual({ bothPass: 0, onlyX: 4, onlyY: 0, bothFail: 0 });
    expect(comparison.toolCall.table).toEqual({ bothPass: 0, onlyX: 2, onlyY: 0, bothFail: 0 });
    // b = 4, c = 0: p = 2 * C(4,0) / 2^4 = 2 / 16 = 0.125.
    expect(comparison.coding.pExact).toBeCloseTo(0.125, 12);
    expect(comparison.coding.differencePoints).toBe(100);
    expect(comparison.coding.wallClockRatio).toBeCloseTo(100 / 300, 12);
    const reverse = compareArms(broken.result, ref.result, SUBSET);
    expect(reverse.coding.table).toEqual({ bothPass: 0, onlyX: 0, onlyY: 4, bothFail: 0 });
  });

  it('fills all four cells when the arms mix reference and broken answers', () => {
    // X passes coding tasks 0 and 1, Y passes 0 and 2: a = 1 (task 0), b = 1 (task 1),
    // c = 1 (task 2), d = 1 (task 3); then p = 1 (tie).
    const pick = (passing: readonly number[]): ArmResult['records'] =>
      CODING.map((id, index) => {
        const source = passing.includes(index) ? ref : broken;
        const found = source.result.records.find((r) => r.taskId === id);
        if (found === undefined) throw new Error(`missing ${id}`);
        return found;
      });
    const x: ArmResult = { ...ref.result, records: pick([0, 1]) };
    const y: ArmResult = { ...broken.result, records: pick([0, 2]) };
    const comparison = compareArms(x, y, SUBSET);
    expect(comparison.coding.table).toEqual({ bothPass: 1, onlyX: 1, onlyY: 1, bothFail: 1 });
    expect(comparison.coding.pExact).toBe(1);
    expect(comparison.missingX).toEqual(TOOLS);
  });

  it('keeps everything in the results directory and reads it back', async () => {
    expect(ref.path).toBe(join(dir, 'A-ref.jsonl'));
    const reread = await readArmResult(dir, 'B-broken');
    expect(reread?.records).toEqual(broken.result.records);
    const verdict = k2Verdict(ref.result, broken.result, { tasks: SUBSET });
    // 100 points, but n = 4 discordant pairs cannot reach p < 0.05.
    expect(verdict.pass).toBe(false);
    expect(verdict.criteria.find((c) => c.id === 'significance')?.met).toBe(false);
  });

  it(
    'resumes after an interrupt without asking for a recorded task again',
    async () => {
      const tasks = SUBSET.slice(0, 3);
      const asked: string[] = [];
      const reference = solutionAnswerer(() => 'reference');
      const counting: Answerer = (task, signal) => {
        asked.push(task.id);
        return reference(task, signal);
      };
      const controller = new AbortController();
      const arm: Arm = { ...REF, label: 'A-resume' };
      const first = await runArm({
        arm,
        resultsDir: dir,
        tasks,
        answer: counting,
        signal: controller.signal,
        onTask: (_record, done) => {
          if (done === 1) controller.abort();
        },
      });
      expect(first).toMatchObject({ ran: 1, skipped: 0, stopped: true });
      const second = await runArm({ arm, resultsDir: dir, tasks, answer: counting });
      expect(second).toMatchObject({ ran: 2, skipped: 1, stopped: false });
      expect(asked).toEqual(tasks.map((task) => task.id));
      expect(second.result.records.map((r) => r.taskId)).toEqual(tasks.map((task) => task.id));
    },
    within(30_000),
  ); // three real hidden-test child processes; 5 s is too tight on a loaded host

  it('stops on a missing answer by default and records no-answer when told to', async () => {
    const failing: Answerer = () => Promise.reject(new Error('engine went away'));
    const tasks = [getTask('tc-05-no-tool-needed')];
    await expect(
      runArm({ arm: { ...REF, label: 'A-stop' }, resultsDir: dir, tasks, answer: failing }),
    ).rejects.toThrow(/arm A-stop, task tc-05-no-tool-needed: no answer: Error: engine went away/);
    expect((await readArmResult(dir, 'A-stop'))?.records).toEqual([]);

    const recorded = await runArm({
      arm: { ...REF, label: 'A-fail' },
      resultsDir: dir,
      tasks,
      answer: failing,
      onAnswerError: 'fail',
    });
    expect(recorded.result.records).toEqual([
      expect.objectContaining({ outcome: 'no-answer', passed: false, reply: null, testMs: 0 }),
    ]);
  });

  it('needs an answerer or a loopback endpoint', async () => {
    await expect(runArm({ arm: REF, resultsDir: dir })).rejects.toThrow(/baseUrl or answer/);
    await expect(
      runArm({ arm: { ...REF, label: 'remote' }, resultsDir: dir, baseUrl: 'http://10.0.0.1/v1' }),
    ).rejects.toThrow(/loopback engines only/);
  });
});
