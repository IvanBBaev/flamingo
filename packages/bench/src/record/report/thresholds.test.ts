import { describe, expect, it } from 'vitest';
import type { BenchRecord } from '@memfit/contracts';
import { buildRecord, type RecordInput } from '../index.ts';
import { makeReport, parseThresholds, reportMarkdown, type Thresholds } from '../report.ts';

const GIB = 2 ** 30;

const sample = (tMs: number) => ({
  tMs,
  footprintBytes: 5 * GIB,
  modelResidentBytes: GIB,
  swapUsedBytes: 0,
  compressedBytes: 0,
  pressure: 'normal' as const,
});

/** A valid row whose peak and cap are fully proven. */
const ROW: RecordInput = {
  createdAt: '2026-12-01T10:00:00.000Z',
  command: ['memfit', 'bench'],
  host: {
    schema: 'memfit.host-report/0',
    chip: 'Apple M5',
    cores: { perf: 4, eff: 6, gpu: 10 },
    memBytes: 24 * GIB,
    wireLimitBytes: 18 * GIB,
    swapUsedBytes: 0,
    macos: '26.1',
    power: 'ac',
    thermal: 'nominal',
    diskFreeBytes: 200 * GIB,
    macClass: 'M5-24GB',
    engines: [],
    tools: { footprint: true, vmtouch: null, llamaServer: null },
  },
  engine: { recipeId: 'fake', version: '1.0.0', argv: ['node', 'bin.mjs'] },
  model: { file: 'm-Q4_K_M.gguf', sha256: 'a'.repeat(64), sizeBytes: 4, quant: 'Q4', arch: 'x' },
  workload: { name: 'decode-8k', promptSha256: 'b'.repeat(64), maxTokens: 256, repetitions: 3 },
  cache: { state: 'warm', residencyBeforePct: null, method: 'none' },
  enforcement: { mode: 'enforced', capBytes: 8 * GIB, ballastBytes: 0, wiredVerified: true },
  results: { median: 50, min: 49, max: 51, spreadPct: 4, unit: 'tok/s', perRep: [49, 50, 51] },
  timing: { engineStartMs: 42, workloadMs: 100 },
  memory: {
    source: 'footprint',
    residency: 'vmtouch',
    hz: 10,
    startupCovered: true,
    samples: [sample(0), sample(100)],
    peakCp6Bytes: 6 * GIB,
    quality: {
      requestedHz: 10,
      missingSamples: 0,
      maxGapMs: 100,
      polls: 2,
      residentPolls: 2,
      residentHz: 10,
      residentMaxGapMs: 100,
      ballastVerified: null,
    },
  },
  validity: {
    status: 'valid',
    reasons: [],
    inRun: { thermalWorst: 'nominal', thermalSamples: 1 },
    preflight: {
      acPower: true,
      thermal: 'nominal',
      freeBytes: 9 * GIB,
      swapStartBytes: 0,
      settleMs: 0,
      loadAvg1: 1,
    },
  },
  labels: ['enforced', 'phase0'],
};

/** A row of a workload; prefill rows are cold unless `state` says otherwise. */
function row(
  name: BenchRecord['workload']['name'],
  median: number,
  state: 'cold' | 'warm' = name.startsWith('prefill') ? 'cold' : 'warm',
  change: Partial<RecordInput> = {},
) {
  const unit = name.startsWith('ttft') ? 'ms' : 'tok/s';
  const [min, max] = [median - 1, median + 1];
  return buildRecord({
    ...ROW,
    workload: { ...ROW.workload, name },
    cache: { ...ROW.cache, state },
    results: { median, min, max, spreadPct: 1, unit, perRep: [min, median, max] },
    ...change,
  });
}
const id = (r: BenchRecord) => r.id.slice(0, 12);

const K1_ROWS = [row('decode-8k', 20), row('decode-32k', 12), row('prefill-cold-12k', 110)];
const prefill4k = (...extra: BenchRecord[]) => {
  const report = makeReport([...K1_ROWS, ...extra], true);
  const markdown = reportMarkdown(report);
  const line = markdown.split('\n').find((l) => l.startsWith('prefill-cold-4k median ≥30'));
  return { report, markdown, line };
};

describe('the 4K prefill line of --k1 (P0-56)', () => {
  it('AC1: leaves the K1 table and its verdict as they were', () => {
    const [d8, d32, p12] = K1_ROWS.map(id);
    const expected = [
      '## K1 performance checks',
      '',
      '| Recipe | Version | Model | Mac | Cap | 8K median ≥15 | 8K min ≥13.5 | 32K ≥10 | Cold 12K ≥100 | CP6 GiB ≤8 | Result |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      `| fake | 1.0.0 | aaaaaaaaaaaa | M5-24GB | 8 GiB | 20 PASS (${d8}) | 19 PASS (${d8}) | 12 PASS (${d32}) | 110 PASS (${p12}) | 6 PASS (`,
    ].join('\n');
    const without = prefill4k();
    expect(without.markdown).toContain(expected);
    expect(without.report.k1?.[0]?.pass).toBe(true);
    const slow = prefill4k(row('prefill-cold-4k', 20));
    expect(slow.markdown).toContain(expected);
    expect(slow.report.k1?.[0]?.pass).toBe(true);
    expect(Object.keys(slow.report.k1![0]!.checks)).toEqual([
      'decode8',
      'minimum8',
      'decode32',
      'prefill',
      'peak',
    ]);
  });

  it('AC3: says pass, fail or not measured, and takes the worst cold row only', () => {
    const fast = row('prefill-cold-4k', 30);
    const slow = row('prefill-cold-4k', 29.5);
    const warm = row('prefill-cold-4k', 10, 'warm');
    expect(prefill4k(fast, warm).line).toContain(`8 GiB: 30 PASS (${id(fast)})`);
    expect(prefill4k(fast, slow).line).toContain(`8 GiB: 29.5 FAIL (${id(slow)})`);
    expect(prefill4k(warm).line).toMatch(/8 GiB: not measured$/);
    expect(prefill4k().line).toMatch(/8 GiB: not measured$/);
    expect(reportMarkdown(makeReport([], true))).toMatch(/: not measured\n$/);
    expect(reportMarkdown(makeReport(K1_ROWS))).not.toContain('prefill-cold-4k');
  });
});

const K1_FILE: Thresholds = {
  checks: [
    { workload: 'decode-8k', statistic: 'median', comparison: '>=', value: 15 },
    { workload: 'decode-8k', statistic: 'min', comparison: '>=', value: 13.5 },
    { workload: 'decode-32k', statistic: 'median', comparison: '>=', value: 10 },
    { workload: 'prefill-cold-12k', statistic: 'median', comparison: '>=', value: 100 },
  ],
  peakCapGib: 8,
};

describe('thresholds from a file (P0-56)', () => {
  const judge = (rows: BenchRecord[], thresholds: Thresholds) => {
    const report = makeReport(rows, false, { thresholds });
    return { result: report.thresholds!, markdown: reportMarkdown(report) };
  };
  const only = (check: Thresholds['checks'][number]): Thresholds => ({ checks: [check] });

  it('agrees with --k1 when the file holds the K1 checks', () => {
    for (const rows of [K1_ROWS, [...K1_ROWS, row('decode-8k', 14)], K1_ROWS.slice(1)])
      expect(judge(rows, K1_FILE).result.pass).toBe(makeReport(rows, true).k1?.[0]?.pass);
  });

  it('AC2: names a failing check and the row it used', () => {
    const slow = row('decode-8k', 14);
    const { result, markdown } = judge([...K1_ROWS, slow], K1_FILE);
    expect(result.pass).toBe(false);
    expect(markdown).toContain('## Threshold checks: FAIL');
    expect(markdown).toContain(`| decode-8k median ≥ 15 tok/s | 14 | ${id(slow)} | FAIL |`);
    expect(markdown).toContain('| decode-32k median ≥ 10 tok/s | 12 |');
  });

  it('takes the highest value for <=, in the unit of the workload', () => {
    const rows = [row('ttft-warm-8k', 900), row('ttft-warm-8k', 1200)];
    const check = { workload: 'ttft-warm-8k', statistic: 'median', comparison: '<=' } as const;
    expect(judge(rows, only({ ...check, value: 1200 })).result.pass).toBe(true);
    const { markdown } = judge(rows, only({ ...check, value: 1000 }));
    expect(markdown).toContain(`ttft-warm-8k median ≤ 1000 ms | 1200 | ${id(rows[1]!)} | FAIL |`);
  });

  it('fails a check without a row, a warm row of a cold workload, and an empty report', () => {
    const check = {
      workload: 'prefill-cold-16k',
      statistic: 'median',
      comparison: '>=',
      value: 1,
    } as const;
    for (const rows of [K1_ROWS, [row('prefill-cold-16k', 50, 'warm')]]) {
      const { result, markdown } = judge(rows, only(check));
      expect(result.pass).toBe(false);
      expect(markdown).toContain('| – | – | FAIL (not measured) |');
    }
    expect(judge([row('prefill-cold-16k', 50)], only(check)).result.pass).toBe(true);
    const outOfRange = row('prefill-cold-16k', 50, 'cold', {
      engine: { ...ROW.engine, versionCheck: 'out-of-range' },
    });
    for (const rows of [[], [outOfRange]]) {
      expect(judge(rows, only(check)).result).toEqual({ configurations: [], pass: false });
      expect(judge(rows, only(check)).markdown).toContain('nothing was checked');
    }
  });

  it('judges configurations apart: one failing build fails the report', () => {
    const other = row('decode-8k', 5, 'warm', { engine: { ...ROW.engine, version: '2.0.0' } });
    const { result } = judge(
      [K1_ROWS[0]!, other],
      only({ workload: 'decode-8k', statistic: 'median', comparison: '>=', value: 15 }),
    );
    expect(result.configurations.map((c) => [c.version, c.pass]).sort()).toEqual([
      ['1.0.0', true],
      ['2.0.0', false],
    ]);
    expect(result.pass).toBe(false);
  });

  it('says why the peak fails', () => {
    const peak = (peakCapGib: number, change: Partial<RecordInput> = {}) =>
      judge([row('decode-8k', 20, 'warm', change)], { checks: [], peakCapGib }).markdown;
    expect(peak(8)).toMatch(/\| CP6 peak ≤ 8 GiB \| 6 \| \w{12} \| PASS \|/);
    expect(peak(7)).toContain('FAIL (the cap of the rows is 8 GiB)');
    const memory = { ...ROW.memory, peakCp6Bytes: 9 * GIB };
    expect(peak(8, { memory })).toContain('| 9 |');
    expect(peak(8, { memory })).toContain('FAIL (above the cap)');
    expect(peak(8, { memory: { ...ROW.memory, startupCovered: false } })).toContain(
      'FAIL (peak or cap not proven in ',
    );
  });

  it('reads a list or an object, and refuses anything malformed', () => {
    expect(parseThresholds(JSON.stringify(K1_FILE.checks))).toEqual({ checks: K1_FILE.checks });
    expect(parseThresholds(JSON.stringify(K1_FILE))).toEqual(K1_FILE);
    const check = K1_FILE.checks[0]!;
    for (const bad of [
      [],
      {},
      null,
      { checks: [] },
      { checks: [check], peakCapGib: 0 },
      { checks: [check], peak: 8 },
      [{ ...check, workload: 'decode-9k' }],
      [{ ...check, statistic: 'max' }],
      [{ ...check, comparison: '==' }],
      [{ ...check, value: '15' }],
      [{ ...check, note: 'x' }],
    ])
      expect(() => parseThresholds(JSON.stringify(bad)), JSON.stringify(bad)).toThrow();
    expect(() => parseThresholds('[')).toThrow();
  });
});
