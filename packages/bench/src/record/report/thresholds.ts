import { readFile } from 'node:fs/promises';
import { benchWorkloadNameSchema, type BenchRecord } from '@memfit/contracts';
import { z } from 'zod';
import { WORKLOADS } from '../../workloads/index.ts';
import { budget, cap, context } from './columns.ts';
import { GIB, groups, short, table } from './shared.ts';

const checkSchema = z.strictObject({
  workload: benchWorkloadNameSchema,
  statistic: z.enum(['median', 'min']),
  comparison: z.enum(['>=', '<=']),
  /** In the unit of the workload: tok/s, or ms for the `ttft-` workloads. */
  value: z.number().nonnegative(),
});
export type ThresholdCheck = z.infer<typeof checkSchema>;

const thresholdsSchema = z
  .strictObject({
    checks: z.array(checkSchema),
    /** The cap every row must have been held at, and its peak must respect. */
    peakCapGib: z.number().positive().optional(),
  })
  .refine((t) => t.checks.length > 0 || t.peakCapGib !== undefined, 'no check in the file');
export type Thresholds = z.infer<typeof thresholdsSchema>;

/** Parses a list of checks, or `{ "checks": […], "peakCapGib": 8 }`. Throws when malformed. */
export function parseThresholds(text: string): Thresholds {
  const json: unknown = JSON.parse(text);
  const parsed = thresholdsSchema.safeParse(Array.isArray(json) ? { checks: json } : json);
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error).replace(/\s*\n\s*/g, ' '));
  return parsed.data;
}

export async function readThresholds(path: string): Promise<Thresholds> {
  try {
    return parseThresholds(await readFile(path, 'utf8'));
  } catch (error) {
    throw new Error(`thresholds file ${path}: ${(error as Error).message}`, { cause: error });
  }
}

/** The row a check used and what it says. */
export type CheckedRow = { readonly id: string; readonly value: number; readonly pass: boolean };

/**
 * The rows thresholds judge together. Never combine builds, models, host classes or budgets, and
 * never accept a row whose engine version lies outside its recipe's range (P0-30).
 */
export function checkGroups(valid: readonly BenchRecord[]): BenchRecord[][] {
  const accepted = valid.filter((r) => r.engine.versionCheck !== 'out-of-range');
  const grouped = groups(accepted, (r) => [
    r.engine.recipeId,
    r.engine.version,
    r.model.sha256,
    r.host.macClass,
    r.configuration?.machineSha256,
    r.configuration?.recipeSha256,
    r.configuration?.executableSha256,
    r.configuration?.scripts,
    context(r),
    r.configuration?.capMib,
    r.configuration?.method,
    cap(r),
  ]);
  return [...grouped.values()];
}

export function describeGroup(group: readonly BenchRecord[]) {
  const first = group[0]!;
  return {
    recipe: first.engine.recipeId,
    version: first.engine.version,
    model: first.model.sha256.slice(0, 12),
    host: first.host.macClass,
    capBytes: cap(first),
  };
}

/** Judges the worst row of the workload; `null` when no row measured it. */
export function checkRow(group: readonly BenchRecord[], check: ThresholdCheck): CheckedRow | null {
  const { unit, defaultCache } = WORKLOADS[check.workload];
  const value = (r: BenchRecord) => r.results[check.statistic];
  const atLeast = check.comparison === '>=';
  const worst = group
    .filter(
      (r) =>
        r.workload.name === check.workload &&
        r.results.unit === unit &&
        // `--cache warm` on a cold workload measures something else.
        (defaultCache !== 'cold' || r.cache.state === 'cold'),
    )
    .sort((a, b) => (atLeast ? value(a) - value(b) : value(b) - value(a)))[0];
  if (!worst) return null;
  return {
    id: short(worst),
    value: value(worst),
    pass: atLeast ? value(worst) >= check.value : value(worst) <= check.value,
  };
}

/** Whether the row proves its peak: a verified cap and a memory series without holes. */
const provesPeak = (r: BenchRecord) =>
  r.enforcement.mode === 'enforced' &&
  r.enforcement.wiredVerified &&
  r.memory.source === 'footprint' &&
  r.memory.samples.length >= 2 &&
  r.memory.startupCovered === true &&
  r.memory.quality?.missingSamples === 0 &&
  r.memory.quality.maxGapMs <= 200 &&
  r.memory.quality.polls > 0 &&
  r.memory.quality.residentPolls === r.memory.quality.polls &&
  r.memory.quality.residentMaxGapMs !== undefined &&
  r.memory.quality.residentMaxGapMs <= 200 &&
  (r.enforcement.ballastBytes === 0 || r.memory.quality.ballastVerified === true) &&
  r.memory.samples.every(
    (s) =>
      s.modelResidentBytes !== null &&
      s.swapUsedBytes !== null &&
      s.pressure === 'normal' &&
      s.compressedBytes !== null,
  ) &&
  r.memory.hz >= 10 &&
  r.memory.residency === 'vmtouch';

/** Judges the highest peak of the group; `problem` says why it failed. */
export function checkPeak(
  group: readonly BenchRecord[],
  capGib: number,
): CheckedRow & { readonly problem: string | null } {
  const peak = group.reduce((a, b) => (a.memory.peakCp6Bytes >= b.memory.peakCp6Bytes ? a : b));
  const limit = cap(peak);
  const unproven = group.filter((r) => !provesPeak(r)).map(short);
  let problem: string | null = null;
  if (limit !== capGib * GIB) problem = `the cap of the rows is ${budget(limit)}`;
  else if (peak.memory.peakCp6Bytes > limit) problem = 'above the cap';
  else if (unproven.length > 0) problem = `peak or cap not proven in ${unproven.join(', ')}`;
  return {
    id: short(peak),
    value: peak.memory.peakCp6Bytes / GIB,
    pass: problem === null,
    problem,
  };
}

const SIGN = { '>=': '≥', '<=': '≤' } as const;
export const checkName = (c: ThresholdCheck) =>
  `${c.workload} ${c.statistic} ${SIGN[c.comparison]} ${c.value} ${WORKLOADS[c.workload].unit}`;

/** Every check on every configuration. A check without a row fails, and so does an empty report. */
export function thresholdResults(valid: readonly BenchRecord[], thresholds: Thresholds) {
  const { checks, peakCapGib } = thresholds;
  const configurations = checkGroups(valid).map((group) => {
    const results = checks.map((check) => {
      const row = checkRow(group, check);
      return {
        check: checkName(check),
        id: row?.id ?? null,
        value: row?.value ?? null,
        pass: row?.pass ?? false,
        problem: row ? null : 'not measured',
      };
    });
    if (peakCapGib !== undefined)
      results.push({ check: `CP6 peak ≤ ${peakCapGib} GiB`, ...checkPeak(group, peakCapGib) });
    return { ...describeGroup(group), checks: results, pass: results.every((c) => c.pass) };
  });
  return { configurations, pass: configurations.length > 0 && configurations.every((c) => c.pass) };
}

export function thresholdsMarkdown(result: ReturnType<typeof thresholdResults>): string {
  const heading = '## Threshold checks: ' + (result.pass ? 'PASS' : 'FAIL');
  if (result.configurations.length === 0)
    return heading + '\n\nNo valid record with an engine version in range: nothing was checked.';
  const rows = result.configurations.flatMap((c) =>
    c.checks.map((r) => [
      c.recipe,
      c.version,
      c.model,
      c.host,
      budget(c.capBytes),
      r.check,
      r.value ?? '–',
      r.id ?? '–',
      (r.pass ? 'PASS' : 'FAIL') + (r.problem === null ? '' : ` (${r.problem})`),
    ]),
  );
  return (
    heading +
    '\n\n' +
    table(
      ['Recipe', 'Version', 'Model', 'Mac', 'Cap', 'Check', 'Value', 'Row used', 'Result'],
      rows,
    )
  );
}
