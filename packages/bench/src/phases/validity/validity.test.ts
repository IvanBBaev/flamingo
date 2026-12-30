import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  benchRecordSchema,
  memorySeriesSchema,
  validityReportSchema,
  type BenchRecord,
  type HostReport,
  type MemorySample,
  type MemorySeries,
} from '@memfit/contracts';
import { fakeEngineArgs, FAKE_ENGINE_BIN, startFakeEngine } from '@memfit/engine-fake';
import {
  defaultCollaborators,
  runBench,
  type OpenEngine,
  type BenchCollaborators,
} from '../../runner/index.ts';
import { seriesSampler } from '../../sampling/index.ts';
import {
  assertComparable,
  aaCalibration,
  calibratedValidityPhase,
  canaryCheck,
  checkPreflight,
  inRunReasons,
  validityPhase,
  VALIDITY_THRESHOLDS,
  withReasons,
  type ValidityContext,
} from './index.ts';

// On a host whose load is above its core count the limits of whole runs are six times wider.
const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

const MIB = 2 ** 20;
const GIB = 2 ** 30;

/** A host a valid run may start on: AC power, nominal thermal state, no swap. */
const HOST: HostReport = {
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
};

function context(
  host: Partial<HostReport> = {},
  extra: Partial<Pick<ValidityContext, 'freeBytes' | 'loadAvg1'>> = {},
): ValidityContext {
  return {
    flags: { recipe: 'r.json', model: 'm.gguf', ctx: 2048, reps: 1, parity: false, out: 'o' },
    workload: 'sustained',
    cacheState: 'warm',
    host: { ...HOST, ...host },
    modelPath: '/m.gguf',
    freeBytes: 8 * GIB,
    loadAvg1: 0.5,
    ...extra,
  };
}

function sample(tMs: number, swapUsedBytes: number, pressure: MemorySample['pressure']) {
  return {
    tMs,
    footprintBytes: 4 * GIB,
    modelResidentBytes: null,
    swapUsedBytes,
    compressedBytes: 0,
    pressure,
  } satisfies MemorySample;
}

function series(samples: MemorySample[]): MemorySeries {
  return { source: 'footprint', residency: 'unknown', hz: 10, samples, peakCp6Bytes: 4 * GIB };
}

describe('pre-flight', () => {
  it('passes a clean machine and records what it saw', () => {
    const report = checkPreflight(context());
    expect(report).toEqual({
      status: 'valid',
      reasons: [],
      inRun: { thermalWorst: 'unknown', thermalSamples: 0 },
      preflight: {
        settleMs: 0,
        acPower: true,
        thermal: 'nominal',
        freeBytes: 8 * GIB,
        swapStartBytes: 0,
        loadAvg1: 0.5,
      },
    });
    expect(validityReportSchema.safeParse(report).success).toBe(true);
  });

  it('names every failed check', () => {
    const report = checkPreflight(
      context(
        { power: 'battery', thermal: 'warning-2', swapUsedBytes: 13 * GIB },
        { freeBytes: 214 * MIB, loadAvg1: 3 },
      ),
    );
    expect(report.status).toBe('INVALID');
    expect(report.reasons).toEqual([
      'on battery',
      'thermal: warning-2',
      'free RAM 214 MiB below 2048 MiB',
      'swap in use at start: 13312 MiB',
      'background load 3.00 above 2.50 (10 cores)',
    ]);
    expect(validityReportSchema.safeParse(report).success).toBe(true);
  });

  it.each([
    [false, []],
    [true, ['low power mode']],
    [null, ['low power mode unreadable']],
  ])('records Low Power Mode %s and gives %j', (lowPowerMode, reasons) => {
    const report = checkPreflight(context({ lowPowerMode }));
    expect(report.reasons).toEqual(reasons);
    expect(report.status).toBe(reasons.length === 0 ? 'valid' : 'INVALID');
    expect(report.preflight.lowPowerMode).toBe(lowPowerMode);
    expect(validityReportSchema.parse(report)).toEqual(report);
  });

  it('rejects the thermal state fair', () => {
    expect(checkPreflight(context({ thermal: 'fair' }))).toMatchObject({
      status: 'INVALID',
      reasons: ['thermal: fair'],
    });
  });

  it('is the validity phase the runner calls by default', async () => {
    expect(defaultCollaborators().validity).toBe(validityPhase);
    expect(await validityPhase(context({ thermal: 'unknown' }))).toEqual({
      status: 'done',
      report: expect.objectContaining({ status: 'INVALID', reasons: ['thermal: unknown'] }),
    });
  });

  it('keeps the contract strict', () => {
    const valid = checkPreflight(context());
    expect(validityReportSchema.safeParse({ ...valid, extra: 1 }).success).toBe(false);
    expect(validityReportSchema.safeParse({ ...valid, status: 'INVALID' }).success).toBe(false);
    expect(validityReportSchema.safeParse({ ...valid, reasons: ['x'] }).success).toBe(false);
  });
});

describe('in-run rule (ADR 0002 §2)', () => {
  it('accepts zero swap delta and normal pressure throughout', () => {
    const memory = series([sample(0, 64 * MIB, 'normal'), sample(100, 64 * MIB, 'normal')]);
    expect(inRunReasons(memory, 64 * MIB)).toEqual([]);
  });

  it('reports the largest swap delta and the worst pressure', () => {
    const memory = series([
      sample(0, 0, 'normal'),
      sample(100, 300 * MIB, 'warn'),
      sample(200, 120 * MIB, 'normal'),
    ]);
    expect(inRunReasons(memory, 0)).toEqual(['swap delta 300 MiB', 'pressure: warn']);
    expect(inRunReasons(series([sample(0, 0, 'critical')]), 2 * MIB)).toEqual([
      'swap delta -2 MiB',
      'pressure: critical',
    ]);
  });

  it('cannot call a run without samples clean', () => {
    expect(inRunReasons(series([]), 0)).toEqual([
      'in-run: no memory samples, swap and pressure unverified',
    ]);
  });

  it('turns a valid report INVALID and keeps its pre-flight', () => {
    const report = withReasons(checkPreflight(context()), ['swap delta 1 MiB']);
    expect(report.status).toBe('INVALID');
    expect(report.preflight.freeBytes).toBe(8 * GIB);
    expect(withReasons(checkPreflight(context()), []).status).toBe('valid');
  });

  it('allows no swap delta and only normal pressure by default', () => {
    expect(VALIDITY_THRESHOLDS.maxSwapDeltaBytes).toBe(0);
    expect(VALIDITY_THRESHOLDS.inRunPressure).toBe('normal');
    expect(Object.isFrozen(VALIDITY_THRESHOLDS)).toBe(true);
  });
});

describe('missed footprint peak', () => {
  const clean = [sample(0, 0, 'normal'), sample(100, 0, 'normal')];
  const peaks = (sampledMib: number, kernelMib: number, extra: Partial<MemorySeries> = {}) =>
    memorySeriesSchema.parse({
      ...series(clean),
      sampledPeakBytes: sampledMib * MIB,
      kernelPeakBytes: kernelMib * MIB,
      ...extra,
    });
  const reason = (kernelMib: number, sampledMib: number) =>
    `footprint peak missed between samples: kernel ${kernelMib} MiB, ` +
    `sampled ${sampledMib} MiB (kernel adds the peak of each process)`;

  it('AC1: rejects a kernel peak 300 MiB above the sampled one', () => {
    const reasons = inRunReasons(peaks(4096, 4396), 0);
    expect(reasons).toEqual([reason(4396, 4096)]);
    const report = withReasons(checkPreflight(context()), reasons);
    expect(report.status).toBe('INVALID');
    expect(validityReportSchema.parse(report)).toEqual(report);
  });

  it.each([
    // Below 6400 MiB the 64 MiB decide, above it the 1 %.
    ['64 MiB', 4096, 4160, 4161],
    ['1 %', 10_000, 10_100, 10_101],
  ])('AC1: allows a difference of exactly %s', (_, sampled, allowed, tooHigh) => {
    expect(inRunReasons(peaks(sampled, allowed), 0)).toEqual([]);
    expect(inRunReasons(peaks(sampled, tooHigh), 0)).toEqual([reason(tooHigh, sampled)]);
  });

  it('never rejects a kernel peak below the sampled one', () => {
    expect(inRunReasons(peaks(4096, 3000), 0)).toEqual([]);
  });

  it('AC2: gives no reason when either peak is absent', () => {
    const { kernelPeakBytes, sampledPeakBytes, ...older } = peaks(4096, 4396);
    expect(inRunReasons(older, 0)).toEqual([]);
    expect(inRunReasons({ ...older, kernelPeakBytes }, 0)).toEqual([]);
    expect(inRunReasons({ ...older, sampledPeakBytes }, 0)).toEqual([]);
  });

  it('stands after the swap and pressure reasons', () => {
    const memory = peaks(4096, 4396, { samples: [sample(0, 300 * MIB, 'warn')] });
    expect(inRunReasons(memory, 0)).toEqual([
      'swap delta 300 MiB',
      'pressure: warn',
      reason(4396, 4096),
    ]);
  });

  it('accepts a process tree whose processes peak together', () => {
    // A server of 4000 MiB and a small helper of 96 MiB whose own peak was 20 MiB higher.
    expect(inRunReasons(peaks(4096, 4000 + 116, { treeChanges: 1 }), 0)).toEqual([]);
  });

  it('cannot tell a missed spike from processes that peak at different times', () => {
    // A 500 MiB helper ends before the server grows from 100 to 4000 MiB: every sample is
    // right, but the kernel sum is 4500 MiB. Known limit: rejected, with or without a change
    // of the tree, because the series does not hold the number of processes.
    for (const treeChanges of [2, 0])
      expect(inRunReasons(peaks(4000, 4500, { treeChanges }), 0)).toEqual([reason(4500, 4000)]);
  });

  it('keeps paging and purgeable memory as evidence', () => {
    const memory = peaks(4096, 4096, {
      paging: { pageIns: 9e6, pageOuts: 9e6, swapIns: 9e6, swapOuts: 9e6 },
      minFreeBytes: 0,
      treePurgeablePeakBytes: 8 * GIB,
    });
    expect(inRunReasons(memory, 0)).toEqual([]);
  });

  it('keeps the provisional tolerance with the other thresholds', () => {
    expect(VALIDITY_THRESHOLDS.footprintPeakTolerancePct).toBe(1);
    expect(VALIDITY_THRESHOLDS.footprintPeakToleranceBytes).toBe(64 * MIB);
    const strict = {
      ...VALIDITY_THRESHOLDS,
      footprintPeakTolerancePct: 0,
      footprintPeakToleranceBytes: 0,
    };
    expect(inRunReasons(peaks(4096, 4097), 0, strict)).toEqual([reason(4097, 4096)]);
  });
});

/** The fields A/A and canary read; the rest of a record does not matter to them. */
function record(median: number, overrides: { recipeId?: string; sha256?: string } = {}) {
  return {
    configuration: {
      ctx: 32768,
      executableSha256: 'a'.repeat(64),
      recipeSha256: 'b'.repeat(64),
      machineSha256: 'c'.repeat(64),
    },
    cache: { state: 'warm' },
    enforcement: { mode: 'unenforced' },
    engine: { recipeId: overrides.recipeId ?? 'llama-cpp', version: '1', argv: [] },
    model: { sha256: overrides.sha256 ?? 'a'.repeat(64) },
    workload: { name: 'decode-8k' },
    results: { unit: 'tok/s', median },
  } as unknown as BenchRecord;
}

describe('A/A calibration and canary', () => {
  it('measures the A/A spread against its bound', () => {
    expect(aaCalibration(record(100), record(104))).toEqual({ spreadPct: 3.92, boundPct: 5 });
    expect(() => aaCalibration(record(100), record(100, { sha256: 'b'.repeat(64) }))).toThrow(
      /differ in model/,
    );
  });

  it('measures the canary against its reference row', () => {
    expect(canaryCheck(record(90), record(100))).toEqual({ recipeId: 'llama-cpp', deltaPct: -10 });
    expect(() => canaryCheck(record(90), record(0))).toThrow(/median of 0/);
  });

  it('adds the calibration to every report and fails the run when it is off', async () => {
    const phase = calibratedValidityPhase({
      aa: aaCalibration(record(100), record(112)),
      canary: canaryCheck(record(99), record(100)),
    });
    const outcome = await phase(context());
    if (outcome.status !== 'done') throw new Error('not run');
    expect(outcome.report.aa).toEqual({ spreadPct: 11.32, boundPct: 5 });
    expect(outcome.report.canary).toEqual({ recipeId: 'llama-cpp', deltaPct: -1 });
    expect(outcome.report.reasons).toEqual(['A/A spread 11.32 % above 5 %']);
    expect(validityReportSchema.safeParse(outcome.report).success).toBe(true);

    const clean = await calibratedValidityPhase({ canary: { recipeId: 'x', deltaPct: 2 } })(
      context(),
    );
    expect(clean).toEqual({ status: 'done', report: expect.objectContaining({ status: 'valid' }) });
  });
});

describe('runner wiring', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'memfit-validity-'));
    await writeFile(join(dir, 'dummy-Q4_K_M.gguf'), 'not a real model');
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const openFake: OpenEngine = () =>
    Promise.resolve({
      recipeId: 'fake-engine',
      version: '0.0.0-fake',
      basePath: '/v1',
      logprobs: true,
      async launch(values) {
        const options = { decodeRate: 20_000, ctx: values.ctx };
        const handle = await startFakeEngine(options, { spawn });
        return {
          baseUrl: handle.url,
          pid: handle.pid,
          argv: ['node', FAKE_ENGINE_BIN, ...fakeEngineArgs(options)],
          stop: () => handle.stop(),
        };
      },
    });

  async function runWith(samples: MemorySample[], overrides: Partial<BenchCollaborators> = {}) {
    const run = await runBench(
      {
        flags: {
          recipe: join(dir, 'fake.json'),
          model: join(dir, 'dummy-Q4_K_M.gguf'),
          ctx: 2048,
          reps: 1,
          parity: false,
          out: join(dir, 'out'),
          workloads: ['sustained'],
        },
        command: ['memfit', 'bench'],
      },
      {
        ...defaultCollaborators(),
        openEngine: openFake,
        probeHost: () => Promise.resolve(HOST),
        probeThermal: () => Promise.resolve('nominal'),
        sampler: seriesSampler(series(samples)),
        freeMemory: () => 8 * GIB,
        loadAvg1: () => 0.5,
        home: dir,
        lockPath: join(dir, 'bench.lock'),
        warn: () => undefined,
        // The cache and parity phases are other stories; here they report nothing missing.
        cache: (phase) =>
          Promise.resolve({
            status: 'done',
            report: {
              cache: { state: phase.cacheState, residencyBeforePct: null, method: 'none' },
              enforcement: { mode: 'unenforced', freeBytes: 8 * GIB },
            },
          }),
        parity: () => Promise.resolve({ status: 'not-run', reason: 'parity: not requested' }),
        ...overrides,
      },
    );
    const only = run.records[0];
    if (only === undefined) throw new Error('no record');
    return only;
  }

  it('records thermal warnings and leaves nominal workloads valid', async () => {
    const samples = [sample(0, 0, 'normal')];
    const hot = await runWith(samples, { probeThermal: async () => 'warning-1' });
    expect(hot.validity).toMatchObject({
      status: 'INVALID',
      reasons: ['thermal in run: warning-1'],
      inRun: { thermalWorst: 'warning-1' },
    });
    const clean = await runWith(samples);
    expect(clean.validity.status).toBe('valid');
    expect(clean.validity.inRun.thermalWorst).toBe('nominal');
    expect(clean.validity.inRun.thermalSamples).toBeGreaterThan(0);
  });

  it(
    'round-trips the new host facts and keeps machineSha256',
    async () => {
      const samples = [sample(0, 0, 'normal')];
      const before = await runWith(samples);
      const host: HostReport = {
        ...HOST,
        model: 'Mac17,2',
        gpuWorkingSetBytes: 17 * GIB,
        lowPowerMode: false,
        availableBytes: 12 * GIB,
        otherEngines: [],
        notes: ['iogpu.wired_limit_mb unset; using the estimated default 1 bytes'],
      };
      const after = await runWith(samples, { probeHost: () => Promise.resolve(host) });
      const read = benchRecordSchema.parse(JSON.parse(JSON.stringify(after)));
      expect(read).toEqual(after);
      expect(read.host).toEqual(host);
      expect(read.validity.status).toBe('valid');
      expect(read.validity.preflight.lowPowerMode).toBe(false);
      expect(read.validity.preflight.availableBytes).toBe(12 * GIB);
      expect(read.configuration?.machineSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(read.configuration?.machineSha256).toBe(before.configuration?.machineSha256);
    },
    within(30_000),
  );

  it.each([10_000, Infinity])(
    'settles before launching or invalidates after 180 seconds (quiet at %s)',
    async (quietAt) => {
      let ms = 0;
      let started = false;
      const record = await runWith([sample(0, 0, 'normal')], {
        wait: async (delay) => {
          expect(delay).toBe(5000);
          ms += delay;
        },
        now: () => (started ? ++ms : ms),
        probeThermal: async () => {
          started = true;
          return 'nominal';
        },
        loadAvg1: () => (ms >= quietAt ? 0 : 4),
      });
      expect(record.validity.preflight.settleMs).toBe(Math.min(quietAt, 180_000));
      if (Number.isFinite(quietAt)) {
        expect(record.validity.status).toBe('valid');
      } else {
        expect(record.validity.status).toBe('INVALID');
        expect(record.validity.reasons[0]).toMatch(/^background load/);
      }
    },
  );

  it(
    'AC3: swap growth during the run makes the record INVALID with a swap delta reason',
    async () => {
      const grown = await runWith([sample(0, 0, 'normal'), sample(100, 300 * MIB, 'normal')]);
      expect(grown.validity).toMatchObject({
        status: 'INVALID',
        reasons: expect.arrayContaining(['swap delta 300 MiB']) as string[],
        preflight: { swapStartBytes: 0 },
      });
      expect(grown.validity.reasons.filter((reason) => reason.startsWith('swap'))).toEqual([
        'swap delta 300 MiB',
      ]);

      const clean = await runWith([sample(0, 0, 'normal'), sample(100, 0, 'normal')]);
      expect(clean.validity.reasons.filter((reason) => reason.startsWith('swap'))).toEqual([]);
    },
    within(30_000),
  );
});

it('permits only the explicitly selected comparison dimension', () => {
  const a = record(100);
  const changed = (patch: Partial<NonNullable<BenchRecord['configuration']>>) => ({
    ...a,
    configuration: { ...a.configuration!, ...patch },
  });
  for (const [mode, b] of [
    ['cross-build', changed({ executableSha256: 'd'.repeat(64) })],
    ['cross-machine', changed({ machineSha256: 'd'.repeat(64) })],
    ['cross-budget', changed({ capMib: 8192 })],
  ] as const) {
    expect(() => aaCalibration(a, b)).toThrow(/differ/);
    expect(() => canaryCheck(a, b)).toThrow(/differ/);
    expect(() => assertComparable(a, b, 'compare', mode)).not.toThrow();
    expect(() => assertComparable(a, changed({ ctx: 8192 }), 'compare', mode)).toThrow(/ctx/);
    expect(() => assertComparable(a, changed({ cache: 'cold' }), 'compare', mode)).toThrow(
      /policy/,
    );
  }
});

it('drops only the engine or only the model file in the two modes of P0-57', () => {
  const a = record(100);
  const model = { ...a.model, arch: 'x', experts: null };
  const base = { ...a, model } as BenchRecord;
  const changed = (patch: object, configuration: object = {}): BenchRecord => ({
    ...base,
    ...patch,
    configuration: { ...base.configuration!, ...configuration },
  });
  const engine = changed(
    { engine: { recipeId: 'other', version: '2', argv: [] } },
    { recipeSha256: 'd'.repeat(64), executableSha256: 'd'.repeat(64), batch: 1, kvK: 'q8_0' },
  );
  const file = changed({ model: { ...model, sha256: 'd'.repeat(64) } });
  expect(() => assertComparable(base, engine, 'compare', 'cross-engine')).not.toThrow();
  expect(() => assertComparable(base, engine, 'compare', 'cross-quant')).toThrow(/recipe/);
  expect(() => assertComparable(base, file, 'compare', 'cross-quant')).not.toThrow();
  expect(() => assertComparable(base, file, 'compare', 'cross-engine')).toThrow(/model/);

  for (const mode of ['cross-engine', 'cross-quant'] as const)
    for (const [key, patch] of [
      ['ctx', { ctx: 8192 }],
      ['machine', { machineSha256: 'd'.repeat(64) }],
      ['engine cap', { capMib: 8192 }],
      ['enforcement', { enforcedGb: 8 }],
      ['policy', { cache: 'cold' }],
      ['prompt', { promptSha256: 'd'.repeat(64) }],
    ] as const)
      expect(() => assertComparable(base, changed({}, patch), 'compare', mode)).toThrow(
        `the records differ in ${key}`,
      );

  // Another model is not another quantisation.
  const other = changed({ model: { ...model, sha256: 'd'.repeat(64), arch: 'y' } });
  expect(() => assertComparable(base, other, 'compare', 'cross-quant')).toThrow(/architecture/);
});
