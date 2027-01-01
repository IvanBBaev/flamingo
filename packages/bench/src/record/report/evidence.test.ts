import { describe, expect, it } from 'vitest';
import { buildRecord, type RecordInput } from '../index.ts';
import { makeReport, reportMarkdown } from '../report.ts';

const GIB = 2 ** 30;

/** A row as it was written before round 4: none of the evidence fields. */
const OLD: RecordInput = {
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
  engine: { recipeId: 'fake', version: '1.0.0', argv: ['fake'] },
  model: {
    file: 'm.gguf',
    sha256: 'a'.repeat(64),
    sizeBytes: 4,
    quant: 'Q4_K_M',
    arch: 'unknown',
  },
  workload: { name: 'decode-8k', promptSha256: 'b'.repeat(64), maxTokens: 256, repetitions: 3 },
  cache: { state: 'warm', residencyBeforePct: null, method: 'none' },
  enforcement: { mode: 'unenforced', freeBytes: GIB },
  results: { median: 50, min: 49, max: 51, spreadPct: 4, unit: 'tok/s', perRep: [49, 50, 51] },
  timing: { engineStartMs: 42, workloadMs: 100 },
  memory: {
    source: 'footprint',
    residency: 'vmtouch',
    hz: 10,
    samples: [
      {
        tMs: 0,
        footprintBytes: 5 * GIB,
        modelResidentBytes: 0,
        swapUsedBytes: 0,
        compressedBytes: 0,
        pressure: 'normal',
      },
    ],
    peakCp6Bytes: 5 * GIB,
  },
  validity: {
    status: 'valid',
    reasons: [],
    preflight: {
      acPower: true,
      thermal: 'nominal',
      freeBytes: GIB,
      swapStartBytes: 0,
      settleMs: 0,
      loadAvg1: 0,
    },
    inRun: { thermalWorst: 'nominal', thermalSamples: 1 },
  },
  labels: ['unenforced', 'phase0'],
};

const NEW: RecordInput = {
  ...OLD,
  engine: { ...OLD.engine, servedModel: 'm.gguf' },
  model: {
    ...OLD.model,
    experts: null,
    estimate: {
      rule: 'gguf-estimate/1',
      ctx: 8192,
      weightsBytes: 4 * GIB,
      expertBytes: 0,
      kvBytes: GIB,
      kvElementBytes: 2,
      computeBytes: GIB / 2,
      totalBytes: 5.5 * GIB,
    },
  },
  host: {
    ...OLD.host,
    model: 'Mac17,2',
    gpuWorkingSetBytes: null,
    availableBytes: 12 * GIB,
    otherEngines: [{ name: 'ollama', residentBytes: 2 * GIB }],
    lowPowerMode: false,
    notes: [],
  },
  enforcement: {
    mode: 'enforced',
    capBytes: 8 * GIB,
    ballastBytes: GIB,
    wiredVerified: true,
    baselineBytes: 3 * GIB,
    starter: 'vmtouch -l',
    userWireLimitBytes: 20 * GIB,
  },
  memory: {
    ...OLD.memory,
    samples: OLD.memory.samples.map((s) => ({ ...s, systemPurgeableBytes: GIB / 4 })),
    sampledPeakBytes: 5 * GIB,
    kernelPeakBytes: 5.25 * GIB,
    paging: { pageIns: 7, pageOuts: 1, swapIns: 2, swapOuts: 3 },
    minFreeBytes: 0,
    treePurgeablePeakBytes: GIB / 8,
    notes: ['one note'],
  },
  requests: {
    reasoningEvents: { min: 0, max: 12 },
    firstAnswerMedianMs: null,
    cachedTokensMax: null,
    engineDecode: { medianTps: 51.5, maxDiffPct: -2.25 },
    enginePrefill: { medianTps: 0, maxDiffPct: null },
    corpusSha256: 'c'.repeat(64),
    tokensPerWord: 1.3,
    templateTokens: 21,
  },
  labels: ['enforced', 'phase0'],
};

describe('evidence block (P0-70)', () => {
  it('AC2: shows every stored value, and tells zero and unknown from absent', () => {
    const report = makeReport([buildRecord(NEW)]);
    expect(report.evidence[0]).toMatchObject({
      estimate: { measuredPeakBytes: 5 * GIB, measuredMinusEstimateBytes: -0.5 * GIB },
      peaks: { kernelMinusSampledBytes: 0.25 * GIB },
      systemPurgeablePeakBytes: GIB / 4,
    });
    const text = reportMarkdown(report).split('## Evidence')[1]!;
    for (const [name, value] of [
      [
        'Memory estimate',
        '5.500 GiB at 8192 tokens (weights 4.000 GiB, KV 1.000 GiB, compute 0.500 GiB; gguf-estimate/1)',
      ],
      ['Measured peak', '5.000 GiB'],
      ['Measured minus estimate', '-0.500 GiB'],
      ['Experts', 'none, a dense model'],
      ['Kernel footprint peak', '5.250 GiB'],
      ['Sampled footprint peak', '5.000 GiB'],
      ['Kernel minus sampled', '+0.250 GiB'],
      ['Paging, whole Mac', 'page-ins 7, page-outs 1, swap-ins 2, swap-outs 3'],
      ['Least free memory', '0.000 GiB'],
      ['Purgeable peak, engine', '0.125 GiB'],
      ['Purgeable peak, whole Mac', '0.250 GiB'],
      ['Memory notes', 'one note'],
      ['Served model', 'm.gguf'],
      ['Cached prompt tokens', 'not reported by the engine, reuse not checked'],
      ['Decode by the engine', '51.5 tok/s, largest difference -2.3 %'],
      ['Prefill by the engine', '0.0 tok/s, largest difference unknown'],
      ['Reasoning events per request', '0 to 12'],
      ['First answer event', 'no answer reached'],
      ['Prompt corpus', 'c'.repeat(12)],
      ['Tokens per word', '1.300'],
      ['Template tokens', '21.0'],
      ['Mac model', 'Mac17,2'],
      ['GPU working set', 'unknown'],
      ['Available memory', '12.000 GiB'],
      ['Other engines', 'ollama 2.000 GiB'],
      ['Low Power Mode', 'off'],
      ['Host notes', 'none'],
      ['Ballast baseline', '3.000 GiB'],
      ['Ballast starter', 'vmtouch -l'],
      ['User wire limit', '20.000 GiB'],
    ])
      expect(text).toContain(`| ${name} | ${value} |`);
  });

  it('AC2: a record from before the round has an empty block', () => {
    const old = buildRecord(OLD);
    const report = makeReport([old]);
    expect(JSON.parse(JSON.stringify(report.evidence))).toEqual([
      { id: old.id.slice(0, 12), recipe: 'fake', workload: 'decode-8k', host: {}, ballast: {} },
    ]);
    expect(reportMarkdown(report)).toContain(
      `### ${old.id.slice(0, 12)}: fake, decode-8k\n\nEvidence: not recorded`,
    );
  });

  it('finds the purgeable peak in series longer than a function argument list', () => {
    const row = buildRecord(NEW);
    const sample = row.memory.samples[0]!;
    const samples = Array.from({ length: 160_000 }, () => sample);
    samples[75_000] = { ...sample, systemPurgeableBytes: GIB };
    const report = makeReport([{ ...row, memory: { ...row.memory, samples } }]);
    expect(report.evidence[0]?.systemPurgeablePeakBytes).toBe(GIB);
  });

  it('distinguishes a zero purgeable reading from missing readings', () => {
    const row = buildRecord(OLD);
    const absent = row.memory.samples[0]!;
    const samples = [absent, { ...absent, systemPurgeableBytes: 0 }, absent];
    const report = makeReport([{ ...row, memory: { ...row.memory, samples } }]);
    expect(report.evidence[0]?.systemPurgeablePeakBytes).toBe(0);
    expect(makeReport([row]).evidence[0]?.systemPurgeablePeakBytes).toBeUndefined();
  });

  it('gives a peak nobody sampled no difference, and says why a cap was not applied', () => {
    const report = makeReport([
      buildRecord({
        ...NEW,
        memory: { ...OLD.memory, samples: [], peakCp6Bytes: 0 },
        enforcement: {
          mode: 'unenforced',
          freeBytes: GIB,
          requestedBytes: 8 * GIB,
          reason: 'no ballast',
        },
      }),
    ]);
    const text = reportMarkdown(report);
    expect(text).toContain('| Measured peak | not recorded |');
    expect(text).not.toContain('Measured minus estimate');
    expect(text).toContain('| Cap not applied | no ballast |');
  });

  it('keeps evidence with the sorted row when display IDs repeat', () => {
    const slow = { ...buildRecord(NEW), id: 'a'.repeat(12) + 'b'.repeat(52) };
    const fast = {
      ...buildRecord({ ...OLD, results: { ...OLD.results, median: 70 } }),
      id: 'a'.repeat(64),
    };
    const report = makeReport([fast, slow], false, { sort: 'median' });
    expect(report.valid.map((row) => row.median)).toEqual([50, 70]);
    expect(report.evidence.map((e) => e.peaks?.kernelMinusSampledBytes)).toEqual([
      0.25 * GIB,
      undefined,
    ]);
  });

  it('never substitutes evidence from a row hidden by status', () => {
    const shown = { ...buildRecord(NEW), id: 'a'.repeat(64) };
    const hidden = {
      ...buildRecord({
        ...OLD,
        validity: { ...OLD.validity, status: 'INVALID', reasons: ['on battery'] },
      }),
      id: 'a'.repeat(12) + 'b'.repeat(52),
    };
    const report = makeReport([shown, hidden], false, { filter: { status: 'valid' } });
    expect(report.evidence).toEqual(makeReport([shown]).evidence);
  });

  it('follows the rows of the tables: valid first, then INVALID, each in the order of --sort', () => {
    const slow = buildRecord({ ...OLD, results: { ...OLD.results, median: 10 } });
    const fast = buildRecord(OLD);
    const invalid = buildRecord({
      ...OLD,
      results: { ...OLD.results, median: 1 },
      validity: { ...OLD.validity, status: 'INVALID', reasons: ['x'] },
    });
    const report = makeReport([invalid, fast, slow], false, { sort: 'median' });
    expect(report.evidence.map((e) => e.id)).toEqual(
      [...report.valid, ...report.invalid].map((r) => r.id),
    );
    expect(report.evidence).toHaveLength(3);
  });
});
