import type { BenchRecord } from '@memfit/contracts';
import { assertComparable, comparisonKey, type Comparison } from '../../phases/validity/index.ts';
import { distribution } from '../../workloads/statistics.ts';
import { byId, GIB, groups, short, table } from './shared.ts';

/**
 * Default tolerances of a comparison, in percent. Provisional until the X1 calibration (P0-08)
 * measures how much two runs of the same build differ.
 */
export const COMPARE_TOLERANCES = Object.freeze({
  /** Largest change of the median result either way, and largest growth of a latency. */
  resultPct: 10,
  /** Largest growth of the CP6 peak. */
  memoryPct: 2,
});

/**
 * Verdict on one compared quantity. Only `exceeded` fails a pair: a value that is missing or
 * was measured another way proves nothing, and is shown as `?` instead of being read as 0.
 */
export type QuantityStatus =
  | 'within'
  | 'exceeded'
  /** At least one of the two rows does not hold the value. */
  | 'not-recorded'
  /** Both rows hold it, measured with different tools. */
  | 'not-comparable'
  /** The workload does not measure it. */
  | 'not-applicable';

/** A quantity where lower is better, in the two rows of a pair. */
export type ComparedQuantity = {
  readonly before: number | null;
  readonly after: number | null;
  /** Null without two comparable values, and when the value before is 0 and the one after not. */
  readonly deltaPct: number | null;
  readonly status: QuantityStatus;
};

/** Why a pair failed. `unpaired`: a row or a repetition has no counterpart. */
export type CompareFailure = 'unpaired' | 'speed' | 'memory' | 'ttft' | 'inter-token';

export type ComparedPair = {
  readonly pairedDelta: ReturnType<typeof distribution> | null;
  readonly unit: BenchRecord['results']['unit'] | undefined;
  readonly workload: BenchRecord['workload']['name'] | undefined;
  readonly before: string | null;
  readonly after: string | null;
  /** Change of the median result (`unit`), not of a latency. */
  readonly deltaPct: number | null;
  readonly peakCp6Bytes: ComparedQuantity;
  readonly ttftP50Ms: ComparedQuantity;
  readonly interTokenMedianMs: ComparedQuantity;
  readonly failed: readonly CompareFailure[];
  readonly pass: boolean;
};

export type CompareResult = {
  readonly mode: Comparison;
  readonly failureRate: { readonly before: number | null; readonly after: number | null };
  readonly tolerance: number;
  readonly memoryTolerance: number;
  readonly pairs: readonly ComparedPair[];
  readonly pass: boolean;
};

function changePct(before: number, after: number): number | null {
  if (before === 0) return after === 0 ? 0 : null;
  return (100 * (after - before)) / before;
}

function growth(before: number | null, after: number | null, tolerance: number): ComparedQuantity {
  if (before === null || after === null)
    return { before, after, deltaPct: null, status: 'not-recorded' };
  const deltaPct = changePct(before, after);
  // A null change is a rise from 0: above every tolerance.
  const exceeded = deltaPct === null || deltaPct > tolerance;
  return { before, after, deltaPct, status: exceeded ? 'exceeded' : 'within' };
}

/** A series without samples stores a peak of 0 that nobody measured. */
const peakOf = (r: BenchRecord | undefined) =>
  r && r.memory.samples.length > 0 ? r.memory.peakCp6Bytes : null;

function comparePeak(
  x: BenchRecord | undefined,
  y: BenchRecord | undefined,
  tolerance: number,
): ComparedQuantity {
  const peak = growth(peakOf(x), peakOf(y), tolerance);
  // Resident set size is not `phys_footprint`, and without residency the model is not counted.
  const sameTools =
    x?.memory.source === y?.memory.source && x?.memory.residency === y?.memory.residency;
  return peak.status === 'not-recorded' || sameTools
    ? peak
    : { ...peak, deltaPct: null, status: 'not-comparable' };
}

/**
 * Pairs the valid rows of two sets by their comparison key, oldest first, and judges each
 * pair. The result may move by `tolerance` percent either way; the CP6 peak may grow by
 * `memoryTolerance` percent, and the p50 time to first token and (decode only) the median
 * time between tokens by `tolerance`. A drop in memory or latency never fails.
 */
export function compareRecords(
  left: readonly BenchRecord[],
  right: readonly BenchRecord[],
  tolerance: number = COMPARE_TOLERANCES.resultPct,
  mode: Comparison = 'strict',
  memoryTolerance: number = COMPARE_TOLERANCES.memoryPct,
): CompareResult {
  for (const pct of [tolerance, memoryTolerance])
    if (!Number.isFinite(pct) || pct < 0) throw new Error('invalid tolerance');
  const valid = (rows: readonly BenchRecord[]) =>
    groups(
      rows
        .filter((r) => r.validity.status === 'valid')
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || byId(a, b)),
      (r) => [comparisonKey(r, mode)],
    );
  const comparePair = (x: BenchRecord | undefined, y: BenchRecord | undefined): ComparedPair => {
    if (x && y) assertComparable(x, y, 'compare', mode);
    const workload = (x ?? y)?.workload.name;
    const deltaPct = x && y ? changePct(x.results.median, y.results.median) : null;
    const pairedDelta =
      x && y && x.results.perRep.length === y.results.perRep.length
        ? distribution(y.results.perRep.map((v, index) => v - x.results.perRep[index]!))
        : null;
    const peakCp6Bytes = comparePeak(x, y, memoryTolerance);
    const ttftP50Ms = growth(
      x?.latency?.ttftMs.p50 ?? null,
      y?.latency?.ttftMs.p50 ?? null,
      tolerance,
    );
    const interTokenMedianMs: ComparedQuantity = workload?.startsWith('decode-')
      ? growth(
          x?.latency?.interTokenMedianMs ?? null,
          y?.latency?.interTokenMedianMs ?? null,
          tolerance,
        )
      : { before: null, after: null, deltaPct: null, status: 'not-applicable' };
    const failed: CompareFailure[] = [];
    if (pairedDelta === null) failed.push('unpaired');
    if (x && y && (deltaPct === null || Math.abs(deltaPct) > tolerance)) failed.push('speed');
    if (peakCp6Bytes.status === 'exceeded') failed.push('memory');
    if (ttftP50Ms.status === 'exceeded') failed.push('ttft');
    if (interTokenMedianMs.status === 'exceeded') failed.push('inter-token');
    return {
      pairedDelta,
      unit: (x ?? y)?.results.unit,
      workload,
      before: x ? short(x) : null,
      after: y ? short(y) : null,
      deltaPct,
      peakCp6Bytes,
      ttftP50Ms,
      interTokenMedianMs,
      failed,
      pass: failed.length === 0,
    };
  };
  const a = valid(left),
    b = valid(right);
  const pairs: ComparedPair[] = [];
  for (const k of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const before = a.get(k) ?? [],
      after = b.get(k) ?? [];
    for (let i = 0; i < Math.max(before.length, after.length); i++)
      pairs.push(comparePair(before[i], after[i]));
  }
  const failureRate = (rows: readonly BenchRecord[]) =>
    rows.length ? rows.filter((r) => r.validity.status !== 'valid').length / rows.length : null;
  return {
    mode,
    failureRate: { before: failureRate(left), after: failureRate(right) },
    tolerance,
    memoryTolerance,
    pairs,
    pass: pairs.length > 0 && pairs.every((p) => p.pass),
  };
}

const FAILURE_NAMES: Record<CompareFailure, string> = {
  unpaired: 'missing counterpart',
  speed: 'speed',
  memory: 'memory',
  ttft: 'time to first token',
  'inter-token': 'time between tokens',
};

/** `before → after (change)`; `?` for what a row does not hold. */
function quantityCell(q: ComparedQuantity, scale = 1): string {
  if (q.status === 'not-applicable') return 'n/a';
  if (q.before === null && q.after === null) return '?';
  const value = (v: number | null) => (v === null ? '?' : (v / scale).toFixed(2));
  const change =
    q.deltaPct === null ? '?' : (q.deltaPct > 0 ? '+' : '') + q.deltaPct.toFixed(2) + '%';
  return `${value(q.before)} → ${value(q.after)} (${change})`;
}

export function compareMarkdown(result: CompareResult): string {
  const pct = (v: number | null) => (v === null ? '?' : (100 * v).toFixed(1) + '%');
  const parts = [
    'Comparison mode ' +
      result.mode +
      '. Invalid records before ' +
      pct(result.failureRate.before) +
      ', after ' +
      pct(result.failureRate.after) +
      '.',
    'A pair fails when the median result changes by more than ' +
      result.tolerance +
      '%, a latency grows by more than ' +
      result.tolerance +
      '% or the CP6 peak grows by more than ' +
      result.memoryTolerance +
      '%. A question mark is a value that is not recorded or not comparable; it does not fail a pair.',
    table(
      [
        'Before',
        'After',
        'Workload',
        'Delta %',
        'Paired median',
        'Paired 95% CI',
        'CP6 peak (GiB)',
        'TTFT P50 (ms)',
        'Inter-token (ms)',
        'Result',
        'Failed on',
      ],
      result.pairs.map((p) => [
        p.before ?? 'missing',
        p.after ?? 'missing',
        p.workload ?? '?',
        p.deltaPct?.toFixed(2) ?? 'unknown',
        p.pairedDelta ? String(p.pairedDelta.median) + ' ' + p.unit : '?',
        p.pairedDelta?.median95
          ? [p.pairedDelta.median95.low, p.pairedDelta.median95.high].join('–')
          : '?',
        quantityCell(p.peakCp6Bytes, GIB),
        quantityCell(p.ttftP50Ms),
        quantityCell(p.interTokenMedianMs),
        p.pass ? 'PASS' : 'FAIL',
        p.failed.map((f) => FAILURE_NAMES[f]).join(', '),
      ]),
    ),
  ];
  const mixed = result.pairs.filter((p) => p.peakCp6Bytes.status === 'not-comparable').length;
  if (mixed)
    parts.push(
      `Memory was not compared in ${mixed} pair(s): the peaks were measured with different tools.`,
    );
  return parts.join('\n\n') + '\n';
}
