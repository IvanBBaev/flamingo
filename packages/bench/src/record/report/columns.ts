import type { BenchRecord, EnforcementReport } from '@memfit/contracts';
import { distribution } from '../../workloads/statistics.ts';
import { footprintPoints } from './footprint.ts';
import { GIB, short } from './shared.ts';

export const DEFAULT_CONTEXT = 32768;

/** v0 keeps the context in the command. The CLI applies the last flag or its default. */
export function context(row: BenchRecord) {
  if (row.configuration) return row.configuration.ctx;
  let value = DEFAULT_CONTEXT;
  row.command.forEach((arg, i) => {
    if (arg === '--ctx') value = Number(row.command[i + 1]);
    if (arg.startsWith('--ctx=')) value = Number(arg.slice(6));
  });
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('invalid --ctx in ' + row.id);
  return value;
}

export const cap = (r: BenchRecord) =>
  r.enforcement.mode === 'enforced' ? r.enforcement.capBytes : null;
export const budget = (n: number | null) => (n === null ? 'unenforced' : n / GIB + ' GiB');

/** The values of one report row, as `--report --json` prints them. */
export function fields(r: BenchRecord) {
  // A series without samples stores a peak of 0 that nobody measured.
  const peak = r.memory.samples.length > 0 ? r.memory.peakCp6Bytes : null;
  const limit = cap(r);
  return {
    id: short(r),
    recipe: r.engine.recipeId,
    version: r.engine.version,
    versionCheck: r.engine.versionCheck ?? null,
    quant: r.model.quant,
    workload: r.workload.name,
    ctx: context(r),
    repetitions: r.workload.repetitions,
    cache: r.cache.state,
    capBytes: limit,
    enforcement: r.enforcement,
    dispersion: distribution(r.results.perRep),
    latency: r.latency ?? null,
    median: r.results.median,
    min: r.results.min,
    unit: r.results.unit,
    spreadPct: r.results.spreadPct,
    peakCp6Bytes: peak,
    /** The cap minus the peak: negative above the cap, null without a cap or a peak. */
    headroomBytes: limit === null || peak === null ? null : limit - peak,
    footprint: footprintPoints(r),
    requestedHz: r.memory.quality?.requestedHz ?? null,
    achievedHz: r.memory.hz,
    maxGapMs: r.memory.quality?.maxGapMs ?? null,
    missingSamples: r.memory.quality?.missingSamples ?? null,
    residencyCoverage: r.memory.quality?.polls
      ? r.memory.quality.residentPolls / r.memory.quality.polls
      : null,
    residentHz: r.memory.quality?.residentHz ?? null,
    residentMaxGapMs: r.memory.quality?.residentMaxGapMs ?? null,
    treeChanges: r.memory.treeChanges ?? null,
    startupCovered: r.memory.startupCovered ?? null,
    engineStartMs: r.timing.engineStartMs,
    parity: r.parity ?? null,
    labels: r.labels,
  };
}
export type Row = ReturnType<typeof fields>;

export const NOT_RECORDED = 'not recorded';
export const gib = (bytes: number | null) => (bytes === null ? null : (bytes / GIB).toFixed(3));

function enforcement(e: EnforcementReport): string {
  if (e.mode === 'enforced') return e.wiredVerified ? 'verified' : 'NOT verified';
  return e.requestedBytes === undefined
    ? 'none'
    : `none, ${budget(e.requestedBytes)} requested but not applied`;
}

function parity(p: Row['parity']): string | null {
  if (p === null) return null;
  const reference = p.referenceRecordId.slice(0, 12);
  return `${p.pass ? 'pass' : 'FAIL'} (${p.mode}, ${p.agreementTokens} tok, top-1 ${p.top1AgreementPct.toFixed(1)} %, reference ${reference})`;
}

type Column = {
  /** The name `--sort` takes. */
  readonly name: string;
  readonly header: string;
  /** What `--sort` orders by; `null` goes last. */
  readonly value: (r: Row) => string | number | boolean | null;
  /** What the table shows, when it is not the value itself. */
  readonly cell?: (r: Row) => string | number | null;
  /** Shown for `null`. */
  readonly missing?: string;
};

const bytes = (name: string, header: string, value: (r: Row) => number | null): Column => ({
  name,
  header,
  value,
  cell: (r) => gib(value(r)),
  missing: NOT_RECORDED,
});

export const COLUMNS: readonly Column[] = [
  { name: 'id', header: 'ID', value: (r) => r.id },
  { name: 'recipe', header: 'Recipe', value: (r) => r.recipe },
  { name: 'version', header: 'Version', value: (r) => r.version },
  { name: 'version-check', header: 'Version check', value: (r) => r.versionCheck },
  { name: 'quant', header: 'Quant', value: (r) => r.quant },
  { name: 'workload', header: 'Workload', value: (r) => r.workload },
  { name: 'context', header: 'Context', value: (r) => r.ctx },
  { name: 'repetitions', header: 'Repetitions', value: (r) => r.repetitions },
  { name: 'cache', header: 'Cache', value: (r) => r.cache },
  { name: 'cap', header: 'Cap', value: (r) => r.capBytes, cell: (r) => budget(r.capBytes) },
  { name: 'enforcement', header: 'Enforcement', value: (r) => enforcement(r.enforcement) },
  { name: 'median', header: 'Median', value: (r) => r.median },
  { name: 'minimum', header: 'Minimum', value: (r) => r.min },
  { name: 'unit', header: 'Unit', value: (r) => r.unit },
  { name: 'spread', header: 'Spread %', value: (r) => r.spreadPct },
  { name: 'mad', header: 'MAD', value: (r) => r.dispersion.mad },
  { name: 'variance', header: 'Variance', value: (r) => r.dispersion.variance },
  {
    name: 'ci',
    header: 'Median 95% CI',
    value: (r) => r.dispersion.median95?.low ?? null,
    cell: (r) =>
      r.dispersion.median95
        ? [r.dispersion.median95.low, r.dispersion.median95.high].join('–')
        : null,
  },
  {
    name: 'ttft',
    header: 'TTFT P50/P90/P95 (ms)',
    value: (r) => r.latency?.ttftMs.p50 ?? null,
    cell: (r) =>
      r.latency
        ? Object.values(r.latency.ttftMs)
            .map((x) => x ?? '?')
            .join('/')
        : null,
  },
  {
    name: 'inter-token',
    header: 'Inter-token (ms)',
    value: (r) => r.latency?.interTokenMedianMs ?? null,
  },
  {
    name: 'sustained-drop',
    header: 'Sustained drop %',
    value: (r) => r.latency?.sustainedDropPct ?? null,
  },
  {
    name: 'answer',
    header: 'Answer (ms)',
    value: (r) => r.latency?.usableAnswerMedianMs ?? null,
  },
  bytes('peak', 'CP6 peak (GiB)', (r) => r.peakCp6Bytes),
  {
    ...bytes('headroom', 'Headroom to cap (GiB)', (r) => r.headroomBytes),
    cell: (r) => (r.capBytes === null ? 'no cap' : gib(r.headroomBytes)),
  },
  bytes('footprint-ready', 'Footprint ready (GiB)', (r) => r.footprint.readyBytes),
  bytes('footprint-peak', 'Footprint at peak (GiB)', (r) => r.footprint.peakBytes),
  bytes('footprint-end', 'Footprint at end (GiB)', (r) => r.footprint.endBytes),
  { name: 'requested-hz', header: 'Requested Hz', value: (r) => r.requestedHz },
  { name: 'achieved-hz', header: 'Achieved Hz', value: (r) => r.achievedHz },
  { name: 'gap', header: 'Longest gap (ms)', value: (r) => r.maxGapMs },
  { name: 'missing', header: 'Missing', value: (r) => r.missingSamples },
  {
    name: 'residency',
    header: 'Residency %',
    value: (r) => r.residencyCoverage,
    cell: (r) => (r.residencyCoverage === null ? null : (100 * r.residencyCoverage).toFixed(1)),
  },
  { name: 'residency-hz', header: 'Residency Hz', value: (r) => r.residentHz },
  {
    name: 'residency-gap',
    header: 'Longest residency gap (ms)',
    value: (r) => r.residentMaxGapMs,
  },
  { name: 'tree-changes', header: 'Tree changes', value: (r) => r.treeChanges },
  { name: 'startup-covered', header: 'Startup covered', value: (r) => r.startupCovered },
  { name: 'start', header: 'Start (ms)', value: (r) => r.engineStartMs },
  {
    name: 'parity',
    header: 'Parity',
    value: (r) => parity(r.parity),
    missing: NOT_RECORDED,
  },
  { name: 'labels', header: 'Labels', value: (r) => r.labels.join(', ') },
];

export const cells = (r: Row): unknown[] =>
  COLUMNS.map((c) => (c.cell ? c.cell(r) : c.value(r)) ?? c.missing ?? '?');
