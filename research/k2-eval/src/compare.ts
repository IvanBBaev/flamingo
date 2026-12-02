// Paired comparison of two arms and the K2 verdict (joint session CP7):
//   pass  <=>  A >= B + 10 points, McNemar p < 0.05, and median wall-clock(A) <= 3 x B's,
// on the coding tasks, with every coding task scored in both arms and both arms under the same
// budget. The tool-call slice is reported separately and not gated; A vs C is reported only.
import { TASKS, type TaskSpec } from '../tasks/index.ts';
import type { Arm } from './arms.ts';
import {
  differencePoints,
  mcnemarChiSquare,
  mcnemarExact,
  median,
  pairTable,
  type ChiSquareResult,
  type PairTable,
} from './stats.ts';
import type { ArmResult, TaskRecord } from './store.ts';

export type SliceName = 'coding' | 'tool-call';

/** X vs Y over the tasks of one slice that both arms have recorded. */
export type SliceComparison = {
  readonly slice: SliceName;
  /** Tasks of the slice in the task set. */
  readonly planned: number;
  /** Tasks recorded in both arms; the table covers exactly these. */
  readonly paired: number;
  readonly table: PairTable;
  /** Pass rates over the paired tasks, in percent. */
  readonly passRateX: number;
  readonly passRateY: number;
  /** `passRateX - passRateY`, in percentage points. */
  readonly differencePoints: number;
  /** McNemar, exact two-sided binomial on the discordant pairs (the gated p-value). */
  readonly pExact: number;
  /** McNemar, chi-square with continuity correction (reported for reference). */
  readonly chiSquare: ChiSquareResult;
  /** Median model wall-clock per task (`answerMs`), over the paired tasks. */
  readonly medianAnswerMsX: number | null;
  readonly medianAnswerMsY: number | null;
  /** `medianAnswerMsX / medianAnswerMsY`; `null` if either is missing or Y's is 0. */
  readonly wallClockRatio: number | null;
};

export type ArmComparison = {
  readonly x: Arm;
  readonly y: Arm;
  readonly coding: SliceComparison;
  readonly toolCall: SliceComparison;
  /** Task ids of the set that each arm has not recorded yet. */
  readonly missingX: readonly string[];
  readonly missingY: readonly string[];
};

function byId(result: ArmResult): Map<string, TaskRecord> {
  return new Map(result.records.map((record) => [record.taskId, record]));
}

function compareSlice(
  slice: SliceName,
  tasks: readonly TaskSpec[],
  x: Map<string, TaskRecord>,
  y: Map<string, TaskRecord>,
): SliceComparison {
  const pairs: [TaskRecord, TaskRecord][] = [];
  for (const task of tasks) {
    const left = x.get(task.id);
    const right = y.get(task.id);
    if (left !== undefined && right !== undefined) pairs.push([left, right]);
  }
  const table = pairTable(
    pairs.map(([left]) => left.passed),
    pairs.map(([, right]) => right.passed),
  );
  const n = pairs.length;
  const rate = (count: number): number => (n === 0 ? 0 : (count / n) * 100);
  const medianX = median(pairs.map(([left]) => left.answerMs));
  const medianY = median(pairs.map(([, right]) => right.answerMs));
  return {
    slice,
    planned: tasks.length,
    paired: n,
    table,
    passRateX: rate(table.bothPass + table.onlyX),
    passRateY: rate(table.bothPass + table.onlyY),
    differencePoints: differencePoints(table),
    pExact: mcnemarExact(table.onlyX, table.onlyY),
    chiSquare: mcnemarChiSquare(table.onlyX, table.onlyY),
    medianAnswerMsX: medianX,
    medianAnswerMsY: medianY,
    wallClockRatio:
      medianX === null || medianY === null || medianY === 0 ? null : medianX / medianY,
  };
}

/** Pairs two arms task by task over `tasks` (default: the whole set). */
export function compareArms(
  x: ArmResult,
  y: ArmResult,
  tasks: readonly TaskSpec[] = TASKS,
): ArmComparison {
  const left = byId(x);
  const right = byId(y);
  return {
    x: x.arm,
    y: y.arm,
    coding: compareSlice(
      'coding',
      tasks.filter((task) => task.kind === 'module'),
      left,
      right,
    ),
    toolCall: compareSlice(
      'tool-call',
      tasks.filter((task) => task.kind === 'tool-call'),
      left,
      right,
    ),
    missingX: tasks.filter((task) => !left.has(task.id)).map((task) => task.id),
    missingY: tasks.filter((task) => !right.has(task.id)).map((task) => task.id),
  };
}

export type K2Thresholds = {
  /** A must beat B by at least this many percentage points. */
  readonly marginPoints: number;
  /** McNemar exact p must be below this. */
  readonly alpha: number;
  /** A's median wall-clock may be at most this multiple of B's. */
  readonly maxWallClockRatio: number;
};

/** The thresholds fixed in the joint session (CP7). */
export const K2_THRESHOLDS: K2Thresholds = { marginPoints: 10, alpha: 0.05, maxWallClockRatio: 3 };

export type CriterionId = 'complete' | 'same-budget' | 'margin' | 'significance' | 'wall-clock';

export type Criterion = {
  readonly id: CriterionId;
  /** Human-readable rule, e.g. `A - B >= 10 points`. */
  readonly rule: string;
  /** The measured value (`null` when it cannot be computed). */
  readonly value: number | null;
  readonly met: boolean;
};

export type K2Verdict = {
  readonly candidate: Arm;
  readonly reference: Arm;
  readonly thresholds: K2Thresholds;
  readonly comparison: ArmComparison;
  readonly criteria: readonly Criterion[];
  /** True only if every criterion is met. */
  readonly pass: boolean;
};

/**
 * The K2 verdict for one budget: candidate (arm A) against margin reference (arm B), on the
 * coding tasks. A pure function of the two arm results.
 */
export function k2Verdict(
  candidate: ArmResult,
  reference: ArmResult,
  options: { readonly tasks?: readonly TaskSpec[]; readonly thresholds?: K2Thresholds } = {},
): K2Verdict {
  if (candidate.arm.role !== 'candidate') {
    throw new TypeError(`K2 candidate must have role candidate, not ${candidate.arm.role}`);
  }
  if (reference.arm.role !== 'margin-reference') {
    throw new TypeError(`K2 reference must have role margin-reference, not ${reference.arm.role}`);
  }
  const thresholds = options.thresholds ?? K2_THRESHOLDS;
  const comparison = compareArms(candidate, reference, options.tasks);
  const coding = comparison.coding;
  const complete = coding.planned > 0 && coding.paired === coding.planned;
  const ratio = coding.wallClockRatio;
  const criteria: Criterion[] = [
    {
      id: 'complete',
      rule: `every coding task scored in both arms (${coding.planned})`,
      value: coding.paired,
      met: complete,
    },
    {
      id: 'same-budget',
      rule: 'A and B ran under the same budget',
      value: candidate.arm.budgetGb,
      met: candidate.arm.budgetGb === reference.arm.budgetGb,
    },
    {
      id: 'margin',
      rule: `A - B >= ${thresholds.marginPoints} points`,
      value: coding.differencePoints,
      met: coding.paired > 0 && coding.differencePoints >= thresholds.marginPoints,
    },
    {
      id: 'significance',
      rule: `McNemar exact p < ${thresholds.alpha}`,
      value: coding.pExact,
      met: coding.pExact < thresholds.alpha,
    },
    {
      id: 'wall-clock',
      rule: `median wall-clock A <= ${thresholds.maxWallClockRatio} x B`,
      value: ratio,
      met: ratio !== null && ratio <= thresholds.maxWallClockRatio,
    },
  ];
  return {
    candidate: candidate.arm,
    reference: reference.arm,
    thresholds,
    comparison,
    criteria,
    pass: criteria.every((criterion) => criterion.met),
  };
}

export type SegmentCheck = {
  readonly comparison: ArmComparison;
  /** True when A and C cannot be told apart on the coding tasks (exact p >= alpha). */
  readonly withinNoise: boolean;
};

/** A vs C (segment check): reported, never gated. */
export function segmentCheck(
  candidate: ArmResult,
  segment: ArmResult,
  options: { readonly tasks?: readonly TaskSpec[]; readonly alpha?: number } = {},
): SegmentCheck {
  if (segment.arm.role !== 'segment-check') {
    throw new TypeError(`segment arm must have role segment-check, not ${segment.arm.role}`);
  }
  const comparison = compareArms(candidate, segment, options.tasks);
  return {
    comparison,
    withinNoise: comparison.coding.pExact >= (options.alpha ?? K2_THRESHOLDS.alpha),
  };
}
