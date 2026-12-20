import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BENCH_RECORD_ID_OMIT,
  benchRecordSchema,
  verifySeal,
  type BenchRecord,
} from '@memfit/contracts';
import { assertComparable } from '../phases/validity/index.ts';

export const DEFAULT_CONTEXT = 32768;
const GIB = 2 ** 30;
const byId = (a: BenchRecord, b: BenchRecord) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Reports fail closed on damaged inputs, unlike opportunistic timing estimates. */
export async function reportInputs(inputs: readonly string[]): Promise<BenchRecord[]> {
  const files = new Set<string>();
  for (const input of inputs) {
    if ((await stat(input)).isDirectory()) {
      for (const f of await readdir(input, { withFileTypes: true })) {
        if (f.isFile() && f.name.endsWith('.json')) files.add(join(input, f.name));
      }
    } else files.add(input);
  }
  const records: BenchRecord[] = [];
  for (const file of [...files].sort()) {
    try {
      const row = benchRecordSchema.parse(JSON.parse(await readFile(file, 'utf8')));
      const { hashOk, idOk } = verifySeal(row, { omit: BENCH_RECORD_ID_OMIT });
      if (!hashOk || !idOk) throw new Error('record id or hash mismatch');
      records.push(row);
    } catch (error) {
      throw new Error(file + ': ' + (error as Error).message, { cause: error });
    }
  }
  return records.sort(byId);
}

/** v0 keeps the context in the command. The CLI applies the last flag or its default. */
function context(row: BenchRecord) {
  if (row.configuration) return row.configuration.ctx;
  let value = DEFAULT_CONTEXT;
  row.command.forEach((arg, i) => {
    if (arg === '--ctx') value = Number(row.command[i + 1]);
    if (arg.startsWith('--ctx=')) value = Number(arg.slice(6));
  });
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('invalid --ctx in ' + row.id);
  return value;
}
const cap = (r: BenchRecord) => (r.enforcement.mode === 'enforced' ? r.enforcement.capBytes : null);
const short = (r: BenchRecord) => r.id.slice(0, 12);
function fields(r: BenchRecord) {
  return {
    id: short(r),
    recipe: r.engine.recipeId,
    version: r.engine.version,
    quant: r.model.quant,
    workload: r.workload.name,
    ctx: context(r),
    cache: r.cache.state,
    capBytes: cap(r),
    median: r.results.median,
    min: r.results.min,
    unit: r.results.unit,
    spreadPct: r.results.spreadPct,
    peakCp6Bytes: r.memory.peakCp6Bytes,
    requestedHz: r.memory.quality?.requestedHz ?? null,
    achievedHz: r.memory.hz,
    maxGapMs: r.memory.quality?.maxGapMs ?? null,
    missingSamples: r.memory.quality?.missingSamples ?? null,
    residencyCoverage: r.memory.quality?.polls
      ? r.memory.quality.residentPolls / r.memory.quality.polls
      : null,
    treeChanges: r.memory.treeChanges ?? null,
    startupCovered: r.memory.startupCovered ?? null,
    engineStartMs: r.timing.engineStartMs,
    labels: r.labels,
  };
}
type Row = ReturnType<typeof fields>;

function groups(rows: readonly BenchRecord[], key: (r: BenchRecord) => unknown[]) {
  const map = new Map<string, BenchRecord[]>();
  for (const r of rows) {
    const k = JSON.stringify(key(r));
    const values = map.get(k) ?? [];
    values.push(r);
    map.set(k, values);
  }
  return map;
}

/** K1 performance thresholds only. Never combine builds, models, host classes or budgets. */
function k1Table(rows: BenchRecord[]) {
  const grouped = groups(rows, (r) => [
    r.engine.recipeId,
    r.engine.version,
    r.model.sha256,
    r.host.macClass,
    cap(r),
  ]);
  return [...grouped.values()].map((group) => {
    const first = group[0]!;
    const check = (
      name: BenchRecord['workload']['name'],
      metric: 'min' | 'median',
      threshold: number,
    ) => {
      const candidates = group.filter(
        (r) =>
          r.workload.name === name &&
          r.results.unit === 'tok/s' &&
          (name !== 'prefill-cold-12k' || r.cache.state === 'cold'),
      );
      const worst = candidates.sort((a, b) => a.results[metric] - b.results[metric])[0];
      return worst
        ? {
            id: short(worst),
            value: worst.results[metric],
            pass: worst.results[metric] >= threshold,
          }
        : null;
    };
    const peak = group.reduce((a, b) => (a.memory.peakCp6Bytes >= b.memory.peakCp6Bytes ? a : b));
    const limit = cap(peak);
    const checks = {
      decode8: check('decode-8k', 'median', 15),
      minimum8: check('decode-8k', 'min', 13.5),
      decode32: check('decode-32k', 'median', 10),
      prefill: check('prefill-cold-12k', 'median', 100),
      peak: {
        id: short(peak),
        value: peak.memory.peakCp6Bytes / GIB,
        pass:
          limit === 8 * GIB &&
          peak.memory.peakCp6Bytes <= limit &&
          group.every(
            (r) =>
              r.enforcement.mode === 'enforced' &&
              r.enforcement.wiredVerified &&
              r.memory.source === 'footprint' &&
              r.memory.samples.length >= 2 &&
              r.memory.startupCovered === true &&
              r.memory.quality?.missingSamples === 0 &&
              r.memory.quality.maxGapMs <= 200 &&
              r.memory.quality.polls > 0 &&
              r.memory.quality.residentPolls === r.memory.quality.polls &&
              (r.enforcement.ballastBytes === 0 || r.memory.quality.ballastVerified === true) &&
              r.memory.samples.every(
                (s) =>
                  s.modelResidentBytes !== null &&
                  s.swapUsedBytes !== null &&
                  s.pressure === 'normal' &&
                  s.compressedBytes !== null,
              ) &&
              r.memory.hz >= 10 &&
              r.memory.residency === 'vmtouch',
          ),
      },
    };
    return {
      recipe: first.engine.recipeId,
      version: first.engine.version,
      model: first.model.sha256.slice(0, 12),
      host: first.host.macClass,
      capBytes: limit,
      checks,
      pass: Object.values(checks).every((c) => c?.pass),
    };
  });
}

export function makeReport(records: readonly BenchRecord[], k1 = false) {
  const rows = [...records].sort(byId);
  const valid = rows.filter((r) => r.validity.status === 'valid');
  return {
    valid: valid.map(fields),
    invalid: rows
      .filter((r) => r.validity.status === 'INVALID')
      .map((r) => ({ ...fields(r), reasons: r.validity.reasons })),
    ...(k1 ? { k1: k1Table(valid) } : {}),
  };
}

function table(headers: string[], rows: unknown[][]) {
  const line = (values: unknown[]) =>
    '| ' +
    values
      .map((v) =>
        String(v)
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('|', '&#124;')
          .replace(/[\r\n]+/g, ' '),
      )
      .join(' | ') +
    ' |';
  return [line(headers), line(headers.map(() => '---')), ...rows.map(line)].join('\n');
}
const budget = (n: number | null) => (n === null ? 'unenforced' : n / GIB + ' GiB');
export function reportMarkdown(report: ReturnType<typeof makeReport>) {
  const headers = [
    'ID',
    'Recipe',
    'Version',
    'Quant',
    'Workload',
    'Context',
    'Cache',
    'Cap',
    'Median',
    'Minimum',
    'Unit',
    'Spread %',
    'CP6 peak (bytes)',
    'Requested Hz',
    'Achieved Hz',
    'Longest gap (ms)',
    'Missing',
    'Residency %',
    'Tree changes',
    'Startup covered',
    'Start (ms)',
    'Labels',
  ];
  const cells = (r: Row) => [
    r.id,
    r.recipe,
    r.version,
    r.quant,
    r.workload,
    r.ctx,
    r.cache,
    budget(r.capBytes),
    r.median,
    r.min,
    r.unit,
    r.spreadPct,
    r.peakCp6Bytes,
    r.requestedHz ?? '?',
    r.achievedHz,
    r.maxGapMs ?? '?',
    r.missingSamples ?? '?',
    r.residencyCoverage === null ? '?' : (100 * r.residencyCoverage).toFixed(1),
    r.treeChanges ?? '?',
    r.startupCovered ?? '?',
    r.engineStartMs,
    r.labels.join(', '),
  ];
  const parts = ['## Valid', table(headers, report.valid.map(cells))];
  if (report.invalid.length)
    parts.push(
      '## INVALID',
      table(
        [...headers, 'Reasons'],
        report.invalid.map((r) => [...cells(r), r.reasons.join('; ')]),
      ),
    );
  if (report.k1)
    parts.push(
      '## K1 performance checks',
      table(
        [
          'Recipe',
          'Version',
          'Model',
          'Mac',
          'Cap',
          '8K median ≥15',
          '8K min ≥13.5',
          '32K ≥10',
          'Cold 12K ≥100',
          'CP6 GiB ≤8',
          'Result',
        ],
        report.k1.map((r) => [
          r.recipe,
          r.version,
          r.model,
          r.host,
          budget(r.capBytes),
          ...Object.values(r.checks).map((c) =>
            c ? c.value + ' ' + (c.pass ? 'PASS' : 'FAIL') + ' (' + c.id + ')' : 'missing',
          ),
          r.pass ? 'PASS' : 'FAIL',
        ]),
      ),
    );
  return parts.join('\n\n') + '\n';
}

export function compareRecords(
  left: readonly BenchRecord[],
  right: readonly BenchRecord[],
  tolerance = 10,
) {
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error('invalid tolerance');
  const key = (r: BenchRecord) => [
    r.engine.recipeId,
    r.model.sha256,
    r.workload.name,
    context(r),
    r.cache.state,
    cap(r),
  ];
  const valid = (rows: readonly BenchRecord[]) =>
    groups(
      rows
        .filter((r) => r.validity.status === 'valid')
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || byId(a, b)),
      key,
    );
  const a = valid(left),
    b = valid(right);
  const pairs = [];
  for (const k of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const before = a.get(k) ?? [],
      after = b.get(k) ?? [];
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const x = before[i],
        y = after[i];
      if (x && y) assertComparable(x, y, 'compare');
      const deltaPct =
        !x || !y
          ? null
          : x.results.median === 0
            ? y.results.median === 0
              ? 0
              : null
            : (100 * (y.results.median - x.results.median)) / x.results.median;
      pairs.push({
        before: x ? short(x) : null,
        after: y ? short(y) : null,
        deltaPct,
        pass: deltaPct !== null && Math.abs(deltaPct) <= tolerance,
      });
    }
  }
  return { tolerance, pairs, pass: pairs.length > 0 && pairs.every((p) => p.pass) };
}
export function compareMarkdown(result: ReturnType<typeof compareRecords>) {
  return (
    table(
      ['Before', 'After', 'Delta %', 'Within ' + result.tolerance + '%'],
      result.pairs.map((p) => [
        p.before ?? 'missing',
        p.after ?? 'missing',
        p.deltaPct?.toFixed(2) ?? 'unknown',
        p.pass ? 'PASS' : 'FAIL',
      ]),
    ) + '\n'
  );
}
