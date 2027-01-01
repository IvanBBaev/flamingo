import type { BenchFailure, BenchRecord } from '@memfit/contracts';
import {
  assertComparable,
  comparisonKey,
  failureKey,
  type Comparison,
} from '../../phases/validity/index.ts';
import { distribution } from '../../workloads/statistics.ts';
import { exitText, failureFields, type FailureRow } from './did-not-fit.ts';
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

/**
 * Why a pair failed. `unpaired`: a row or a repetition has no measured counterpart; when that is
 * because a side did not fit, `didNotFit` of the pair names it.
 */
export type CompareFailure = 'unpaired' | 'speed' | 'memory' | 'ttft' | 'inter-token';

/** What a side of a pair ran, for the modes in which that is the difference. */
export type ComparedSide = {
  readonly recipe: string;
  readonly version: string;
  readonly model: string;
  readonly quant: string;
};

export type ComparedPair = {
  readonly pairedDelta: ReturnType<typeof distribution> | null;
  readonly unit: BenchRecord['results']['unit'] | undefined;
  readonly workload: BenchRecord['workload']['name'] | undefined;
  /** The short id of the record or of the failure document. */
  readonly before: string | null;
  readonly after: string | null;
  /** The sides that are failure documents; absent when both are records. */
  readonly didNotFit?: { readonly before: FailureRow | null; readonly after: FailureRow | null };
  /** Only in `cross-engine` and `cross-quant`. */
  readonly sides?: { readonly before: ComparedSide | null; readonly after: ComparedSide | null };
  /** Only in `cross-quant`: the architecture is unknown, so the files may be of two models. */
  readonly modelUnverified?: true;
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

const sideOf = (e: Entry | undefined): ComparedSide | null =>
  e
    ? {
        recipe: e.engine.recipeId,
        version: e.engine.version,
        model: e.model.file,
        quant: e.model.quant,
      }
    : null;

/** Exact ratio of the decimal value a record serializes, including exponential notation. */
function decimal(value: number) {
  const [mantissa, exponent] = value.toExponential().split('e');
  const [whole, fraction = ''] = mantissa!.split('.');
  const power = Number(exponent) - fraction.length;
  return {
    numerator: BigInt(whole! + fraction) * 10n ** BigInt(Math.max(0, power)),
    denominator: 10n ** BigInt(Math.max(0, -power)),
  };
}

function change(before: number, after: number, tolerance: number) {
  if (before === after) return { deltaPct: 0, exceeded: false };
  if (before === 0) return { deltaPct: null, exceeded: true };
  // Subtraction in binary can put 1 → 1.1 just above 10%. Compare the decimal values
  // by cross multiplication so even the next representable value outside still fails.
  const a = decimal(before);
  const b = decimal(after);
  const t = decimal(tolerance);
  const base = a.numerator * b.denominator;
  const difference = b.numerator * a.denominator - base;
  const magnitude = (difference < 0n ? -difference : difference) * 100n * t.denominator;
  const limit = base * t.numerator;
  const delta = after - before;
  let raw = (100 * delta) / before;
  // Subnormal operands lose relative precision and scaling large differences can overflow.
  // Reuse the decimal ratio in those cases. Keep 34 decimal places so even a one-ulp
  // relative change has room for 17 significant digits before conversion to a number.
  if (!Number.isFinite(raw) || Math.min(before, after) < 2 ** -1022) {
    const scaled = (difference * 100n * 10n ** 34n) / base;
    raw = Number(`${scaled}e-34`);
  }
  const deltaPct = magnitude === limit ? Math.sign(delta) * tolerance : raw;
  return { deltaPct, exceeded: magnitude > limit };
}

function growth(before: number | null, after: number | null, tolerance: number): ComparedQuantity {
  if (before === null || after === null)
    return { before, after, deltaPct: null, status: 'not-recorded' };
  const { deltaPct, exceeded } = change(before, after, tolerance);
  return { before, after, deltaPct, status: after > before && exceeded ? 'exceeded' : 'within' };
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

type Entry = BenchRecord | BenchFailure;
type Slot = { x?: Entry; y?: Entry };
/** The failure documents of the two sides of a comparison. */
export type CompareFailures = {
  readonly before?: readonly BenchFailure[];
  readonly after?: readonly BenchFailure[];
};

const isRecord = (e: Entry | undefined): e is BenchRecord => e !== undefined && 'results' in e;
const oldestFirst = (a: Entry, b: Entry) =>
  Date.parse(a.createdAt) - Date.parse(b.createdAt) || byId(a, b);

/** Puts each failure next to a row of the other side that still has no counterpart. */
function placeFailures(
  slots: Slot[],
  side: 'x' | 'y',
  failures: readonly BenchFailure[],
  mode: Comparison,
) {
  const other = side === 'x' ? 'y' : 'x';
  const key = (e: Entry) => JSON.stringify(failureKey(e, mode));
  for (const failure of [...failures].sort(oldestFirst)) {
    const open = slots.find((slot) => {
      const counterpart = slot[other];
      return !slot[side] && counterpart !== undefined && key(counterpart) === key(failure);
    });
    if (open) open[side] = failure;
    else slots.push({ [side]: failure });
  }
}

/**
 * A mode that ignores the engine or the model file cannot pair a side that holds two of them:
 * which one meets which would depend on their dates.
 */
function assertOneSubject(rows: readonly Entry[], mode: Comparison, side: string) {
  if (mode !== 'cross-engine' && mode !== 'cross-quant') return;
  const subjects = new Map<string, Set<string>>();
  for (const r of rows) {
    const key = JSON.stringify(failureKey(r, mode));
    const c = r.configuration;
    const subject =
      mode === 'cross-engine'
        ? JSON.stringify([
            r.engine.recipeId,
            r.engine.version,
            c?.recipeSha256,
            c?.executableSha256,
          ])
        : r.model.sha256;
    const seen = subjects.get(key) ?? new Set();
    subjects.set(key, seen.add(subject));
    if (seen.size > 1)
      throw new Error(
        `${mode}: the ${side} side holds more than one ` +
          (mode === 'cross-engine' ? 'engine build' : 'model file') +
          ' for one configuration; compare one at a time',
      );
  }
}

/**
 * Pairs the valid rows of two sets by their comparison key, oldest first, and judges each
 * pair. The result may move by `tolerance` percent either way; the CP6 peak may grow by
 * `memoryTolerance` percent, and the p50 time to first token and (decode only) the median
 * time between tokens by `tolerance`. A drop in memory or latency never fails.
 * A failure document takes the place of the row it has no numbers for, and fails its pair.
 */
export function compareRecords(
  left: readonly BenchRecord[],
  right: readonly BenchRecord[],
  tolerance: number = COMPARE_TOLERANCES.resultPct,
  mode: Comparison = 'strict',
  memoryTolerance: number = COMPARE_TOLERANCES.memoryPct,
  failures: CompareFailures = {},
): CompareResult {
  for (const pct of [tolerance, memoryTolerance])
    if (!Number.isFinite(pct) || pct < 0) throw new Error('invalid tolerance');
  const valid = (rows: readonly BenchRecord[]) =>
    groups(rows.filter((r) => r.validity.status === 'valid').sort(oldestFirst), (r) => [
      comparisonKey(r, mode),
    ]);
  const comparePair = ({ x: left, y: right }: Slot): ComparedPair => {
    const x = isRecord(left) ? left : undefined;
    const y = isRecord(right) ? right : undefined;
    if (x && y) assertComparable(x, y, 'compare', mode);
    const workload = (x ?? y)?.workload.name ?? (left ?? right)?.configuration?.workload;
    const dead = {
      before: left && !isRecord(left) ? failureFields(left) : null,
      after: right && !isRecord(right) ? failureFields(right) : null,
    };
    const didNotFit = dead.before !== null || dead.after !== null;
    const speed = x && y ? change(x.results.median, y.results.median, tolerance) : null;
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
    if (speed?.exceeded) failed.push('speed');
    if (peakCp6Bytes.status === 'exceeded') failed.push('memory');
    if (ttftP50Ms.status === 'exceeded') failed.push('ttft');
    if (interTokenMedianMs.status === 'exceeded') failed.push('inter-token');
    return {
      pairedDelta,
      unit: (x ?? y)?.results.unit,
      workload,
      before: left ? short(left) : null,
      after: right ? short(right) : null,
      ...(didNotFit ? { didNotFit: dead } : {}),
      ...(mode === 'cross-engine' || mode === 'cross-quant'
        ? { sides: { before: sideOf(left), after: sideOf(right) } }
        : {}),
      ...(mode === 'cross-quant' && (left ?? right)?.model.arch === 'unknown'
        ? { modelUnverified: true as const }
        : {}),
      deltaPct: speed?.deltaPct ?? null,
      peakCp6Bytes,
      ttftP50Ms,
      interTokenMedianMs,
      failed,
      pass: failed.length === 0,
    };
  };
  const { before: failedLeft = [], after: failedRight = [] } = failures;
  const a = valid(left),
    b = valid(right);
  assertOneSubject([...[...a.values()].flat(), ...failedLeft], mode, 'first');
  assertOneSubject([...[...b.values()].flat(), ...failedRight], mode, 'second');
  const slots: Slot[] = [];
  for (const k of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const before = a.get(k) ?? [],
      after = b.get(k) ?? [];
    for (let i = 0; i < Math.max(before.length, after.length); i++)
      slots.push({
        ...(before[i] ? { x: before[i] } : {}),
        ...(after[i] ? { y: after[i] } : {}),
      });
  }
  placeFailures(slots, 'x', failedLeft, mode);
  placeFailures(slots, 'y', failedRight, mode);
  const pairs = slots.map(comparePair);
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

/** A side that did not fit is no missing counterpart: the run is there, its numbers are not. */
function failedOn(p: ComparedPair): string {
  const names = p.failed
    .filter((f) => f !== 'unpaired' || !p.didNotFit || p.before === null || p.after === null)
    .map((f) => FAILURE_NAMES[f]);
  return [...(p.didNotFit ? ['did not fit'] : []), ...names].join(', ');
}

/** `before → after (change)`; `?` for what a row does not hold. */
function quantityCell(q: ComparedQuantity, scale = 1): string {
  if (q.status === 'not-applicable') return 'n/a';
  if (q.before === null && q.after === null) return '?';
  const value = (v: number | null) => (v === null ? '?' : (v / scale).toFixed(2));
  const change =
    q.deltaPct === null ? '?' : (q.deltaPct > 0 ? '+' : '') + q.deltaPct.toFixed(2) + '%';
  return `${value(q.before)} → ${value(q.after)} (${change})`;
}

/** One side of a pair: its id, what it ran where that differs, and how it ended. */
function sideCell(p: ComparedPair, side: 'before' | 'after', mode: Comparison): string {
  const id = p[side];
  if (id === null) return 'missing';
  const ran = p.sides?.[side];
  const name = ran
    ? mode === 'cross-engine'
      ? `${ran.recipe} ${ran.version} `
      : `${ran.model} (${ran.quant}) `
    : '';
  const dead = p.didNotFit?.[side];
  return name + id + (dead ? `: did not fit (${dead.phase}, ${exitText(dead.exit)})` : '');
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
        sideCell(p, 'before', result.mode),
        sideCell(p, 'after', result.mode),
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
        failedOn(p),
      ]),
    ),
  ];
  const mixed = result.pairs.filter((p) => p.peakCp6Bytes.status === 'not-comparable').length;
  if (mixed)
    parts.push(
      `Memory was not compared in ${mixed} pair(s): the peaks were measured with different tools.`,
    );
  if (result.pairs.some((p) => p.modelUnverified))
    parts.push(
      'The architecture of a model file is unknown: the records cannot show that the files are of one model.',
    );
  return parts.join('\n\n') + '\n';
}
