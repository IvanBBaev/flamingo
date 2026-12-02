// The K2 verdict on synthetic arm results (no model, no hidden tests): every criterion of the
// pass rule (A >= B + 10 points, McNemar exact p < 0.05, median wall-clock A <= 3 x B, complete,
// same budget) is shown to flip the verdict on its own; plus the segment check and the report.
import { describe, expect, it } from 'vitest';
import { CODING_TASKS, TASKS, TOOL_CALL_TASKS, type TaskSpec } from '../tasks/index.ts';
import type { Arm } from './arms.ts';
import { DEFAULT_GENERATION } from './arms.ts';
import { K2_THRESHOLDS, compareArms, k2Verdict, segmentCheck, type K2Verdict } from './compare.ts';
import { formatK2Report, formatP } from './report.ts';
import { mcnemarExact } from './stats.ts';
import type { ArmResult, TaskRecord } from './store.ts';

const A: Arm = { label: 'A-8GB', role: 'candidate', budgetGb: 8, model: 'candidate.gguf' };
const B: Arm = { label: 'B-8GB', role: 'margin-reference', budgetGb: 8, model: 'dense.gguf' };
const C: Arm = { label: 'C-16GB', role: 'segment-check', budgetGb: 16, model: 'low-bit.gguf' };

function record(task: TaskSpec, passed: boolean, answerMs: number): TaskRecord {
  return {
    taskId: task.id,
    category: task.category,
    kind: task.kind,
    passed,
    outcome: passed ? 'pass' : 'fail',
    answerMs,
    testMs: 100,
    finishReason: 'stop',
    promptTokens: 100,
    completionTokens: 200,
    detail: '',
    reply: { content: '', toolCalls: [] },
  };
}

/**
 * An arm over the whole task set: coding task `i` passes when `codingPass(i)`; every tool-call
 * task passes when `toolPass`. Every task takes `answerMs`.
 */
function arm(
  which: Arm,
  codingPass: (index: number) => boolean,
  answerMs: number,
  toolPass = true,
): ArmResult {
  return {
    arm: which,
    generation: DEFAULT_GENERATION,
    records: [
      ...CODING_TASKS.map((task, index) => record(task, codingPass(index), answerMs)),
      ...TOOL_CALL_TASKS.map((task) => record(task, toolPass, answerMs)),
    ],
  };
}

function met(verdict: K2Verdict): Record<string, boolean> {
  return Object.fromEntries(verdict.criteria.map((criterion) => [criterion.id, criterion.met]));
}

const N = CODING_TASKS.length;

describe('compareArms', () => {
  it('pairs coding tasks and the tool-call slice separately', () => {
    // A passes coding 0..59, B passes 0..39: a = 40, b = 20, c = 0, d = N - 60.
    const comparison = compareArms(
      arm(A, (i) => i < 60, 3000, false),
      arm(B, (i) => i < 40, 1000),
    );
    expect(comparison.coding.table).toEqual({
      bothPass: 40,
      onlyX: 20,
      onlyY: 0,
      bothFail: N - 60,
    });
    expect(comparison.coding.paired).toBe(N);
    expect(comparison.coding.differencePoints).toBeCloseTo((20 / N) * 100, 12);
    // n = 20, k = 0: p = 2 / 2^20.
    expect(comparison.coding.pExact).toBeCloseTo(2 / 2 ** 20, 15);
    expect(comparison.coding.wallClockRatio).toBe(3);
    expect(comparison.toolCall.table).toEqual({
      bothPass: 0,
      onlyX: 0,
      onlyY: TOOL_CALL_TASKS.length,
      bothFail: 0,
    });
    expect(comparison.missingX).toEqual([]);
    expect(comparison.missingY).toEqual([]);
  });
});

describe('k2Verdict', () => {
  it('passes when every criterion is met, at exactly 3x wall-clock; tool calls are not gated', () => {
    const verdict = k2Verdict(
      arm(A, (i) => i < 60, 3000, false),
      arm(B, (i) => i < 40, 1000),
    );
    expect(met(verdict)).toEqual({
      complete: true,
      'same-budget': true,
      margin: true,
      significance: true,
      'wall-clock': true,
    });
    expect(verdict.pass).toBe(true);
    expect(verdict.thresholds).toEqual(K2_THRESHOLDS);
  });

  it('fails on the margin alone: 9 discordant pairs = 8.9 points, p = 0.0039', () => {
    // b = 9, c = 0: (9 / 101) * 100 = 8.91 points < 10; p = 2 / 2^9 = 0.00390625.
    const verdict = k2Verdict(
      arm(A, (i) => i < 50, 1000),
      arm(B, (i) => i < 41, 1000),
    );
    expect(verdict.comparison.coding.pExact).toBeCloseTo(0.00390625, 12);
    expect(met(verdict)).toMatchObject({ margin: false, significance: true, 'wall-clock': true });
    expect(verdict.pass).toBe(false);
  });

  it('fails on significance alone: +10.9 points but b = 30, c = 19', () => {
    // A only: coding 0..29 (b = 30); B only: 30..48 (c = 19); diff = 11 / 101 = 10.9 points.
    const verdict = k2Verdict(
      arm(A, (i) => i < 30, 1000),
      arm(B, (i) => i >= 30 && i < 49, 1000),
    );
    expect(verdict.comparison.coding.table).toMatchObject({ onlyX: 30, onlyY: 19 });
    expect(verdict.comparison.coding.pExact).toBeCloseTo(mcnemarExact(30, 19), 15);
    expect(verdict.comparison.coding.pExact).toBeGreaterThan(0.05);
    expect(met(verdict)).toMatchObject({ margin: true, significance: false, 'wall-clock': true });
    expect(verdict.pass).toBe(false);
  });

  it('fails on wall-clock alone: median ratio 3.001', () => {
    const verdict = k2Verdict(
      arm(A, (i) => i < 60, 3001),
      arm(B, (i) => i < 40, 1000),
    );
    expect(verdict.comparison.coding.wallClockRatio).toBeCloseTo(3.001, 12);
    expect(met(verdict)).toMatchObject({ margin: true, significance: true, 'wall-clock': false });
    expect(verdict.pass).toBe(false);
  });

  it('fails while a coding task is unscored in either arm', () => {
    const b = arm(B, (i) => i < 40, 1000);
    const missing = CODING_TASKS[5] as TaskSpec;
    const partial = { ...b, records: b.records.filter((r) => r.taskId !== missing.id) };
    const verdict = k2Verdict(
      arm(A, (i) => i < 60, 3000),
      partial,
    );
    expect(verdict.comparison.missingY).toEqual([missing.id]);
    expect(verdict.comparison.coding.paired).toBe(N - 1);
    expect(met(verdict)).toMatchObject({ complete: false, margin: true, significance: true });
    expect(verdict.pass).toBe(false);
  });

  it('fails when A and B ran under different budgets', () => {
    const verdict = k2Verdict(
      arm(A, (i) => i < 60, 3000),
      arm({ ...B, budgetGb: 12 }, (i) => i < 40, 1000),
    );
    expect(met(verdict)['same-budget']).toBe(false);
    expect(verdict.pass).toBe(false);
  });

  it('fails on an all-concordant table (p = 1, 0 points)', () => {
    const verdict = k2Verdict(
      arm(A, (i) => i < 50, 1000),
      arm(B, (i) => i < 50, 1000),
    );
    expect(verdict.comparison.coding.pExact).toBe(1);
    expect(met(verdict)).toMatchObject({ margin: false, significance: false, 'wall-clock': true });
  });

  it('refuses arms in the wrong roles', () => {
    const a = arm(A, () => true, 1);
    const b = arm(B, () => true, 1);
    expect(() => k2Verdict(b, a)).toThrow(/candidate/);
    expect(() =>
      k2Verdict(
        a,
        arm(C, () => true, 1),
      ),
    ).toThrow(/margin-reference/);
    expect(() => segmentCheck(a, b)).toThrow(/segment-check/);
  });
});

describe('segmentCheck', () => {
  it('reports C within noise of A on a tie (b = c = 5, p = 1)', () => {
    // A only: 0..4; C only: 5..9.
    const check = segmentCheck(
      arm(A, (i) => i < 5, 1000),
      arm(C, (i) => i >= 5 && i < 10, 500),
    );
    expect(check.comparison.coding.table).toMatchObject({ onlyX: 5, onlyY: 5 });
    expect(check.comparison.coding.pExact).toBe(1);
    expect(check.withinNoise).toBe(true);
  });

  it('reports a significant difference', () => {
    const check = segmentCheck(
      arm(A, (i) => i < 60, 1000),
      arm(C, (i) => i < 40, 500),
    );
    expect(check.withinNoise).toBe(false);
  });
});

describe('formatK2Report', () => {
  it('renders the verdict, the 2x2 tables, the slices and the per-category table', () => {
    const a = arm(A, (i) => i < 60, 3000, false);
    const b = arm(B, (i) => i < 40, 1000);
    const c = arm(C, (i) => i < 58, 1500);
    const text = formatK2Report({
      arms: [a, b, c],
      verdicts: [k2Verdict(a, b)],
      segmentChecks: [segmentCheck(a, c)],
    });
    expect(text).toContain('# K2 results');
    expect(text).toContain('## K2 at 8 GB: A-8GB vs B-8GB: PASS');
    expect(text).toContain(`#### Coding tasks: ${N} of ${N} tasks paired`);
    expect(text).toContain('| A-8GB pass | 40 | 20 |');
    expect(text).toContain(`| A-8GB fail | 0 | ${N - 60} |`);
    expect(text).toContain('| McNemar exact p (two-sided binomial) | 1.91e-6 |');
    expect(text).toContain('| Wall-clock ratio A-8GB / B-8GB | 3.00x |');
    expect(text).toContain('#### Tool-call slice (not gated)');
    expect(text).toContain('## Segment check: A-8GB vs C-16GB (reported, not gated)');
    expect(text).toContain('| tool-call | 0 / 14 | 14 / 14 | 14 / 14 |');
    expect(text).not.toMatch(/\n{3,}/);
    expect(text.endsWith('\n')).toBe(true);
    // Every category of the task set has a row.
    for (const category of new Set(TASKS.map((task) => task.category))) {
      expect(text).toContain(`| ${category} |`);
    }
  });

  it('lists unscored tasks and marks a failed verdict', () => {
    const a = arm(A, (i) => i < 50, 1000);
    const b = arm(B, (i) => i < 50, 1000);
    const partial = { ...a, records: a.records.slice(1) };
    const text = formatK2Report({
      title: 'Dry run',
      arms: [partial, b],
      verdicts: [k2Verdict(partial, b)],
    });
    expect(text).toContain('# Dry run');
    expect(text).toContain(': FAIL');
    expect(text).toContain(`- A-8GB has not scored: ${(CODING_TASKS[0] as TaskSpec).id}`);
  });

  it('formats p-values', () => {
    expect(formatP(1)).toBe('1.0000');
    expect(formatP(0.012939453125)).toBe('0.0129');
    expect(formatP(0.000123)).toBe('1.23e-4');
  });
});
