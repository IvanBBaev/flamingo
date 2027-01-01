import { describe, expect, it } from 'vitest';
import type { MemorySeries } from '@memfit/contracts';
import { buildRecord, type RecordInput } from '../index.ts';
import { COMPARE_TOLERANCES, compareMarkdown, compareRecords } from '../report.ts';

const GIB = 2 ** 30;

/** A valid, enforced decode row: 50 tok/s, a 6 GiB peak, 200 ms to the first token. */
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
  enforcement: { mode: 'enforced', capBytes: 8 * GIB, ballastBytes: 1024, wiredVerified: true },
  results: { median: 50, min: 49, max: 51, spreadPct: 4, unit: 'tok/s', perRep: [49, 50, 51] },
  latency: {
    ttftMs: { p50: 200, p90: null, p95: null },
    interTokenMedianMs: 20,
    sustainedDropPct: null,
    usableAnswerMedianMs: 5000,
  },
  timing: { engineStartMs: 42, workloadMs: 100 },
  memory: memory(6 * GIB),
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

function memory(peak: number): MemorySeries {
  return {
    source: 'footprint',
    residency: 'vmtouch',
    hz: 10,
    samples: [
      {
        tMs: 0,
        footprintBytes: peak,
        modelResidentBytes: 0,
        swapUsedBytes: 0,
        compressedBytes: 0,
        pressure: 'normal',
      },
    ],
    peakCp6Bytes: peak,
  };
}

const before = buildRecord(ROW);
const compare = (change: Partial<RecordInput>, base = before) =>
  compareRecords([base], [buildRecord({ ...ROW, ...change })]);
const latency = (change: Partial<NonNullable<RecordInput['latency']>>) => ({
  latency: { ...ROW.latency!, ...change },
});

function measurement(value: number) {
  return buildRecord({
    ...ROW,
    results: {
      ...ROW.results,
      min: value,
      median: value,
      max: value,
      spreadPct: 0,
      perRep: [value, value, value],
    },
    ...latency({ ttftMs: { p50: value, p90: null, p95: null }, interTokenMedianMs: value }),
  });
}

describe('comparison of memory and latency (P0-54)', () => {
  it('accepts both decimal boundaries and reports the exact signed percentage', () => {
    const rise = compareRecords([measurement(1)], [measurement(1.1)]);
    expect(rise.pairs[0]).toMatchObject({
      pass: true,
      deltaPct: 10,
      ttftP50Ms: { status: 'within', deltaPct: 10 },
      interTokenMedianMs: { status: 'within', deltaPct: 10 },
    });
    const fall = compareRecords([measurement(0.1)], [measurement(0.09)]);
    expect(fall.pairs[0]).toMatchObject({ pass: true, deltaPct: -10 });
    expect(compareRecords([measurement(1e-7)], [measurement(1.025e-7)], 2.5).pass).toBe(true);
    const base = buildRecord({ ...ROW, memory: memory(100) });
    expect(compare({ memory: memory(102) }, base).pass).toBe(true);
    expect(compare({ memory: memory(103) }, base).pairs[0]?.failed).toEqual(['memory']);
  });

  it('rejects adjacent values outside the boundary without relaxing zero tolerance', () => {
    const rise = compareRecords([measurement(1)], [measurement(1.1000000000000003)]);
    expect(rise.pairs[0]?.failed).toEqual(['speed', 'ttft', 'inter-token']);
    const fall = compareRecords([measurement(0.1)], [measurement(0.08999999999999998)]);
    expect(fall.pairs[0]?.failed).toEqual(['speed']);
    expect(compareRecords([measurement(1)], [measurement(1 + Number.EPSILON)], 0).pass).toBe(false);
    expect(compareRecords([measurement(0)], [measurement(0)], 0).pass).toBe(true);
    expect(compareRecords([measurement(0)], [measurement(1)]).pairs[0]).toMatchObject({
      deltaPct: null,
      failed: ['speed', 'ttft', 'inter-token'],
    });
  });

  it('serializes finite percentage changes even when scaling the difference would overflow', () => {
    const low = measurement(1e307);
    const high = measurement(1.5e307);
    const rise = compareRecords([low], [high]);
    expect(rise.pairs[0]).toMatchObject({
      deltaPct: 50,
      ttftP50Ms: { deltaPct: 50, status: 'exceeded' },
      interTokenMedianMs: { deltaPct: 50, status: 'exceeded' },
      failed: ['speed', 'ttft', 'inter-token'],
    });
    expect(JSON.stringify(rise)).not.toContain('"deltaPct":null');
    expect(compareMarkdown(rise)).toContain('(+50.00%)');
    expect(compareRecords([low], [high], 50).pass).toBe(true);

    const fall = compareRecords([high], [low]);
    expect(fall.pairs[0]?.deltaPct).toBeCloseTo(-100 / 3, 12);
    expect(fall.pairs[0]?.failed).toEqual(['speed']);
    expect(JSON.stringify(fall)).not.toContain('"deltaPct":null');
    expect(compareMarkdown(fall)).toContain('(-33.33%)');
  });

  it('reports the same subnormal decimal rates used for the verdict in both directions', () => {
    const low = measurement(1e-321);
    const high = measurement(1.1e-321);
    const rise = compareRecords([low], [high], 10.1);
    expect(rise.pairs[0]).toMatchObject({
      pass: true,
      deltaPct: 10,
      ttftP50Ms: { deltaPct: 10, status: 'within' },
      interTokenMedianMs: { deltaPct: 10, status: 'within' },
    });
    expect(compareMarkdown(rise)).toContain('(+10.00%)');
    const fall = compareRecords([high], [low], 9);
    expect(fall.pairs[0]?.deltaPct).toBeCloseTo(-100 / 11, 12);
    expect(fall.pairs[0]?.failed).toEqual(['speed']);
    expect(compareMarkdown(fall)).toContain('(-9.09%)');
  });

  it('keeps a finite decimal percentage on the smallest nonzero baseline', () => {
    const rise = compareRecords([measurement(Number.MIN_VALUE)], [measurement(8.95e-18)]);
    expect(rise.pairs[0]).toMatchObject({
      deltaPct: 1.79e308,
      ttftP50Ms: { deltaPct: 1.79e308, status: 'exceeded' },
      interTokenMedianMs: { deltaPct: 1.79e308, status: 'exceeded' },
    });
    expect(JSON.stringify(rise)).not.toContain('"deltaPct":null');
  });

  it('distinguishes a large drop to zero from an undefined percentage on a zero base', () => {
    const zero = measurement(0);
    const high = measurement(1e307);
    expect(compareRecords([high], [zero]).pairs[0]).toMatchObject({
      deltaPct: -100,
      ttftP50Ms: { deltaPct: -100, status: 'within' },
      failed: ['speed'],
    });
    expect(compareRecords([zero], [high]).pairs[0]).toMatchObject({
      deltaPct: null,
      ttftP50Ms: { deltaPct: null, status: 'exceeded' },
      failed: ['speed', 'ttft', 'inter-token'],
    });
  });

  it('AC1: equal speed with a peak 2 GiB higher fails and names memory', () => {
    const result = compare({ memory: memory(8 * GIB) });
    expect(result.pass).toBe(false);
    expect(result.pairs[0]).toMatchObject({ deltaPct: 0, failed: ['memory'], pass: false });
    expect(result.pairs[0]?.peakCp6Bytes).toMatchObject({
      before: 6 * GIB,
      after: 8 * GIB,
      status: 'exceeded',
    });
    expect(compareMarkdown(result)).toContain('6.00 → 8.00 (+33.33%)');
    expect(compareMarkdown(result)).toContain('| FAIL | memory |');
  });

  it('AC2: a peak within the tolerance passes, and so does a lower one', () => {
    expect(COMPARE_TOLERANCES).toEqual({ resultPct: 10, memoryPct: 2 });
    expect(compare({ memory: memory(Math.round(6 * GIB * 1.015)) }).pass).toBe(true);
    expect(compare({ memory: memory(Math.round(6 * GIB * 1.025)) }).pass).toBe(false);
    expect(compare({ memory: memory(3 * GIB) }).pass).toBe(true);
    const after = [buildRecord({ ...ROW, memory: memory(8 * GIB) })];
    expect(compareRecords([before], after, 10, 'strict', 40).pass).toBe(true);
    expect(() => compareRecords([before], after, 10, 'strict', -1)).toThrow('invalid tolerance');
  });

  it('fails a slower first token and a longer time between tokens, not faster ones', () => {
    const slow = compare(latency({ ttftMs: { p50: 230, p90: null, p95: null } }));
    expect(slow.pairs[0]?.failed).toEqual(['ttft']);
    expect(compareMarkdown(slow)).toContain('| FAIL | time to first token |');
    expect(compare(latency({ interTokenMedianMs: 23 })).pairs[0]?.failed).toEqual(['inter-token']);
    expect(
      compare(latency({ ttftMs: { p50: 50, p90: null, p95: null }, interTokenMedianMs: 5 })).pass,
    ).toBe(true);
  });

  it('compares the time between tokens for decode workloads only', () => {
    const workload = { ...ROW.workload, name: 'ttft-warm-16k' as const };
    const result = compare(
      { workload, ...latency({ interTokenMedianMs: 90 }) },
      buildRecord({ ...ROW, workload }),
    );
    expect(result.pass).toBe(true);
    expect(result.pairs[0]?.interTokenMedianMs.status).toBe('not-applicable');
  });

  it('AC3: rows without the latency block show ? and do not fail', () => {
    const { latency: _latency, ...bare } = ROW;
    const old = buildRecord(bare);
    const none = compareRecords([old], [old]);
    expect(none.pass).toBe(true);
    expect(none.pairs[0]?.ttftP50Ms.status).toBe('not-recorded');
    expect(compareMarkdown(none)).toContain('| ? | ? | PASS |');
    const oneSided = compareRecords([old], [before]);
    expect(oneSided.pass).toBe(true);
    expect(oneSided.pairs[0]?.ttftP50Ms).toMatchObject({ before: null, after: 200 });
    expect(compareMarkdown(oneSided)).toContain('? → 200.00 (?)');
  });

  it('does not read a series without samples as a peak of 0', () => {
    const empty = { ...memory(0), samples: [] };
    const result = compareRecords([buildRecord({ ...ROW, memory: empty })], [before]);
    expect(result.pass).toBe(true);
    expect(result.pairs[0]?.peakCp6Bytes).toMatchObject({ before: null, status: 'not-recorded' });
  });

  it('does not judge peaks measured with different tools, and says so', () => {
    for (const change of [{ source: 'rss-proxy' }, { residency: 'unknown' }] as const) {
      const result = compare({ memory: { ...memory(8 * GIB), ...change } });
      expect(result.pass).toBe(true);
      expect(result.pairs[0]?.peakCp6Bytes.status).toBe('not-comparable');
      expect(compareMarkdown(result)).toContain('Memory was not compared in 1 pair(s)');
    }
  });

  it('still never pairs an unenforced row with an enforced one in a strict comparison', () => {
    const result = compare({ enforcement: { mode: 'unenforced', freeBytes: 9 * GIB } });
    expect(result.pairs.map((p) => p.failed)).toEqual([['unpaired'], ['unpaired']]);
    expect(result.pass).toBe(false);
  });
});
