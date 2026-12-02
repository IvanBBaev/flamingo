// Markdown summary of a K2 run, for the X4 report (P0-13) and the K2 decision record (P0-17).
// Pure formatting: every number comes from ./compare.ts; the raw data are the arm files.
import type { ArmComparison, K2Verdict, SegmentCheck, SliceComparison } from './compare.ts';
import { median } from './stats.ts';
import type { ArmResult, TaskRecord } from './store.ts';

export type K2ReportInput = {
  readonly title?: string;
  readonly arms: readonly ArmResult[];
  /** One per budget: A vs B. */
  readonly verdicts: readonly K2Verdict[];
  /** A vs C, reported only. */
  readonly segmentChecks?: readonly SegmentCheck[];
};

export function formatP(p: number): string {
  return p >= 0.001 ? p.toFixed(4) : p.toExponential(2);
}

function formatPoints(points: number): string {
  return `${points >= 0 ? '+' : ''}${points.toFixed(1)}`;
}

function formatSeconds(ms: number | null): string {
  return ms === null ? 'n/a' : `${(ms / 1000).toFixed(2)} s`;
}

function formatRatio(ratio: number | null): string {
  return ratio === null ? 'n/a' : `${ratio.toFixed(2)}x`;
}

function formatBudget(budgetGb: number | null): string {
  return budgetGb === null ? 'uncapped' : `${budgetGb} GB`;
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|');
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(escapeCell).join(' | ')} |`),
  ];
}

function passCount(records: readonly TaskRecord[]): string {
  return `${records.filter((record) => record.passed).length} / ${records.length}`;
}

function armRows(arms: readonly ArmResult[]): string[] {
  return table(
    ['Arm', 'Role', 'Budget', 'Model', 'Coding passed', 'Tool-call passed', 'Median wall-clock'],
    arms.map(({ arm, records }) => {
      const coding = records.filter((record) => record.kind === 'module');
      const tools = records.filter((record) => record.kind === 'tool-call');
      return [
        arm.label,
        arm.role,
        formatBudget(arm.budgetGb),
        arm.model,
        passCount(coding),
        passCount(tools),
        formatSeconds(median(coding.map((record) => record.answerMs))),
      ];
    }),
  );
}

function sliceLines(comparison: ArmComparison, slice: SliceComparison): string[] {
  const x = comparison.x.label;
  const y = comparison.y.label;
  const t = slice.table;
  const title = slice.slice === 'coding' ? 'Coding tasks' : 'Tool-call slice (not gated)';
  return [
    `#### ${title}: ${slice.paired} of ${slice.planned} tasks paired`,
    '',
    ...table(
      ['', `${y} pass`, `${y} fail`],
      [
        [`${x} pass`, String(t.bothPass), String(t.onlyX)],
        [`${x} fail`, String(t.onlyY), String(t.bothFail)],
      ],
    ),
    '',
    ...table(
      ['Measure', 'Value'],
      [
        [`Pass rate ${x}`, `${slice.passRateX.toFixed(1)} %`],
        [`Pass rate ${y}`, `${slice.passRateY.toFixed(1)} %`],
        [`Difference ${x} - ${y}`, `${formatPoints(slice.differencePoints)} points`],
        ['McNemar exact p (two-sided binomial)', formatP(slice.pExact)],
        [
          'McNemar chi-square (continuity-corrected)',
          `${slice.chiSquare.statistic.toFixed(3)}, p = ${formatP(slice.chiSquare.p)}`,
        ],
        [`Median wall-clock ${x}`, formatSeconds(slice.medianAnswerMsX)],
        [`Median wall-clock ${y}`, formatSeconds(slice.medianAnswerMsY)],
        [`Wall-clock ratio ${x} / ${y}`, formatRatio(slice.wallClockRatio)],
      ],
    ),
    '',
  ];
}

function missingLines(comparison: ArmComparison): string[] {
  const lines: string[] = [];
  for (const [label, missing] of [
    [comparison.x.label, comparison.missingX],
    [comparison.y.label, comparison.missingY],
  ] as const) {
    if (missing.length > 0) lines.push(`- ${label} has not scored: ${missing.join(', ')}`, '');
  }
  return lines;
}

function criterionValue(id: string, value: number | null): string {
  if (value === null) return 'n/a';
  if (id === 'margin') return `${formatPoints(value)} points`;
  if (id === 'significance') return formatP(value);
  if (id === 'wall-clock') return formatRatio(value);
  if (id === 'same-budget') return formatBudget(value);
  return String(value);
}

function verdictLines(verdict: K2Verdict): string[] {
  const { candidate, reference, comparison } = verdict;
  return [
    `## K2 at ${formatBudget(candidate.budgetGb)}: ${candidate.label} vs ${reference.label}: ${verdict.pass ? 'PASS' : 'FAIL'}`,
    '',
    ...table(
      ['Criterion', 'Value', 'Met'],
      verdict.criteria.map((criterion) => [
        criterion.rule,
        criterionValue(criterion.id, criterion.value),
        criterion.met ? 'yes' : 'no',
      ]),
    ),
    '',
    ...missingLines(comparison),
    ...sliceLines(comparison, comparison.coding),
    ...sliceLines(comparison, comparison.toolCall),
  ];
}

function segmentLines(check: SegmentCheck): string[] {
  const { comparison } = check;
  return [
    `## Segment check: ${comparison.x.label} vs ${comparison.y.label} (reported, not gated)`,
    '',
    check.withinNoise
      ? `${comparison.y.label} is within noise of ${comparison.x.label} on the coding tasks (exact p >= alpha).`
      : `${comparison.x.label} and ${comparison.y.label} differ significantly on the coding tasks.`,
    '',
    ...missingLines(comparison),
    ...sliceLines(comparison, comparison.coding),
    ...sliceLines(comparison, comparison.toolCall),
  ];
}

function categoryLines(arms: readonly ArmResult[]): string[] {
  const categories = [
    ...new Set(arms.flatMap(({ records }) => records.map((record) => record.category))),
  ];
  return [
    '## Passed per category',
    '',
    ...table(
      ['Category', ...arms.map(({ arm }) => arm.label)],
      categories.map((category) => [
        category,
        ...arms.map(({ records }) =>
          passCount(records.filter((record) => record.category === category)),
        ),
      ]),
    ),
    '',
  ];
}

/** The K2 summary as Markdown. */
export function formatK2Report(input: K2ReportInput): string {
  const lines = [
    `# ${input.title ?? 'K2 results'}`,
    '',
    'Pass rule (joint session CP7): A >= B + 10 points on the coding tasks with McNemar exact',
    "p < 0.05, and A's median wall-clock <= 3x B's. Wall-clock is the model request per task;",
    'the hidden test is not included. A vs C is reported, not gated.',
    '',
    '## Arms',
    '',
    ...armRows(input.arms),
    '',
    ...input.verdicts.flatMap(verdictLines),
    ...(input.segmentChecks ?? []).flatMap(segmentLines),
    ...categoryLines(input.arms),
  ];
  return `${lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`;
}
