import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { benchRecordSchema, type HostReport } from '@memfit/contracts';
import {
  fakeEngineArgs,
  FAKE_ENGINE_BIN,
  startFakeEngine,
  type FakeEngineHandle,
  type FakeEngineOptions,
} from '@memfit/engine-fake';
import { seriesSampler } from '../../sampling/index.ts';
import { fakeBallastTools, refusingRun } from '../cache/fakes.ts';
import { createCachePhase, type CachePhase } from '../cache/index.ts';
import {
  defaultCollaborators,
  runBench,
  type BenchCollaborators,
  type BenchFlags,
  type OpenEngine,
} from '../../runner/index.ts';
import type { CacheStateName } from '../../runner/types.ts';
import {
  createParityPhase,
  formatParity,
  loadReference,
  PARITY_MAX_TOKENS,
  PARITY_PROMPT_SHA256,
  PARITY_PROMPTS,
  REFERENCE_NOT_ESTABLISHED,
  SELF_REFERENCE,
  type ParityContext,
  type ParityOutcome,
} from './index.ts';

// The reference history test runs several benches against FakeEngine and names its own limit.
// On a host whose load is above its core count that limit is six times wider, as in the runner
// tests; on a quiet host it is unchanged.
const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

const HOST: HostReport = {
  schema: 'memfit.host-report/0',
  chip: 'Apple M5',
  cores: { perf: 4, eff: 6, gpu: 10 },
  memBytes: 24 * 2 ** 30,
  wireLimitBytes: 18 * 2 ** 30,
  swapUsedBytes: 0,
  macos: '26.1',
  power: 'ac',
  thermal: 'nominal',
  diskFreeBytes: 200 * 2 ** 30,
  macClass: 'M5-24GB',
  engines: [],
  tools: { footprint: true, vmtouch: null, llamaServer: null },
};

const FAST = { decodeRate: 50_000, prefillRate: 1_000_000 } as const;
const MODEL_SHA = 'b'.repeat(64);
const REFERENCE_ID = 'a'.repeat(64);

let dir = '';
let model = '';
const engines: FakeEngineHandle[] = [];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-parity-'));
  model = join(dir, 'dummy-Q4_K_M.gguf');
  await writeFile(model, 'not a real model');
});
afterAll(async () => {
  await Promise.all(engines.map((engine) => engine.stop()));
  await rm(dir, { recursive: true, force: true });
});

/** FakeEngine inside this process (parity only needs its HTTP answers). */
async function engine(options: FakeEngineOptions): Promise<FakeEngineHandle> {
  const handle = await startFakeEngine({ ...FAST, ...options });
  engines.push(handle);
  return handle;
}

function context(
  handle: FakeEngineHandle,
  cacheState: CacheStateName,
  extra: Partial<ParityContext> = {},
): ParityContext {
  return {
    flags: {
      recipe: join(dir, 'fake.json'),
      model,
      ctx: 32768,
      reps: 1,
      parity: true,
      out: join(dir, 'out'),
    },
    workload: 'decode-8k',
    cacheState,
    // The cache phase reached the requested state unless a test says otherwise.
    establishedCacheState: cacheState,
    host: HOST,
    modelPath: model,
    apiBase: `${handle.url}/v1`,
    logprobs: true,
    recipeId: 'fake-engine',
    engineVersion: '0.0.0-fake',
    argv: ['node', 'bin.mjs', '--seed', '7'],
    modelSha256: MODEL_SHA,
    ...extra,
  };
}

function done(outcome: ParityOutcome): Extract<ParityOutcome, { status: 'done' }> {
  if (outcome.status !== 'done') throw new Error(`parity not run: ${outcome.reason}`);
  return outcome;
}

/** Runs the reference phase on `handle` and seals it under `REFERENCE_ID` in `storeDir`. */
async function seedReference(
  storeDir: string,
  handle: FakeEngineHandle,
  extra: Partial<ParityContext> = {},
): Promise<ParityOutcome> {
  const outcome = await createParityPhase({ storeDir })(context(handle, 'reference', extra));
  await done(outcome).onSealed?.(REFERENCE_ID);
  return outcome;
}

describe('parity phase against FakeEngine', () => {
  it('AC1: a run diverging at token 40 has agreement length 40', async () => {
    const storeDir = join(dir, 'ac1');
    const reference = await engine({ seed: 7 });
    const diverging = await engine({ seed: 7, divergeAt: 40 });
    await seedReference(storeDir, reference);

    const outcome = done(
      await createParityPhase({ storeDir })(context(diverging, 'cold', { argv: ['other'] })),
    );
    expect(outcome.report.agreementTokens).toBe(40);
    expect(outcome.report.referenceRecordId).toBe(REFERENCE_ID);
    expect(outcome.report.mode).toBe('tolerance');
    // 40 of 64 positions agree in each prompt.
    expect(outcome.report.top1AgreementPct).toBeCloseTo((100 * 40) / PARITY_MAX_TOKENS, 10);
    expect(outcome.report.pass).toBe(false);
    expect(outcome.report.klMean).toBeGreaterThan(0);
    expect(outcome.onSealed).toBeUndefined();
  });

  it('AC2: identical runs are bit-exact and pass', async () => {
    const storeDir = join(dir, 'ac2');
    const reference = await engine({ seed: 7 });
    const self = done(await seedReference(storeDir, reference));
    expect(self.report).toEqual({
      mode: 'bit-exact',
      referenceRecordId: SELF_REFERENCE,
      agreementTokens: PARITY_MAX_TOKENS,
      top1AgreementPct: 100,
      klMean: 0,
      pplDeltaPct: 0,
      aaBoundPct: 0,
      pass: true,
    });

    const again = await engine({ seed: 7 });
    const outcome = done(await createParityPhase({ storeDir })(context(again, 'warm')));
    expect(outcome.report).toEqual({ ...self.report, referenceRecordId: REFERENCE_ID });

    const saved = await loadReference(storeDir, {
      recipeId: 'fake-engine',
      modelSha256: MODEL_SHA,
      ctx: 32768,
      promptSha256: PARITY_PROMPT_SHA256,
    });
    expect(saved?.recordId).toBe(REFERENCE_ID);
    expect(saved?.deterministic).toBe(true);
    expect(saved?.outputs).toHaveLength(PARITY_PROMPTS.length);
  });

  it('AC2: without logprobs KL is absent and prints as n/a, not 0', async () => {
    const storeDir = join(dir, 'ac2-no-logprobs');
    const reference = await engine({ seed: 7 });
    await seedReference(storeDir, reference, { logprobs: false });

    const outcome = done(
      await createParityPhase({ storeDir })(context(reference, 'cold', { logprobs: false })),
    );
    expect(outcome.report.mode).toBe('bit-exact');
    expect(outcome.report.pass).toBe(true);
    expect(outcome.report.agreementTokens).toBe(PARITY_MAX_TOKENS);
    expect('klMean' in outcome.report).toBe(false);
    expect('pplDeltaPct' in outcome.report).toBe(false);
    expect(formatParity(outcome.report)).toContain('KL: n/a');
  });

  it('a different engine version falls back to tolerance mode within the A/A bound', async () => {
    const storeDir = join(dir, 'tolerance');
    const reference = await engine({ seed: 7 });
    await seedReference(storeDir, reference);
    const outcome = done(
      await createParityPhase({ storeDir })(
        context(reference, 'cold', { engineVersion: '0.0.1-fake' }),
      ),
    );
    expect(outcome.report.mode).toBe('tolerance');
    expect(outcome.report.pass).toBe(true);
  });

  it('without a reference the phase does not run and says how to make one', async () => {
    const handle = await engine({ seed: 7 });
    const outcome = await createParityPhase({ storeDir: join(dir, 'empty') })(
      context(handle, 'cold'),
    );
    expect(outcome.status).toBe('not-run');
    expect(outcome.status === 'not-run' && outcome.reason).toMatch(
      /^parity: no reference for fake-engine, model b{12}, ctx 32768; .*--cache reference --parity/,
    );
  });

  it('a reference run whose state was not established is not run and replaces nothing', async () => {
    const storeDir = join(dir, 'unestablished');
    const handle = await engine({ seed: 7 });
    await seedReference(storeDir, handle);
    const phase = createParityPhase({ storeDir, requestTimeoutMs: 2000 });
    // Not reached (`warm` instead), and not known at all (the cache phase did not run). The
    // unreachable address shows that no request is sent: a request would give another reason.
    const unreachable = { apiBase: 'http://127.0.0.1:1/v1' };
    const { establishedCacheState: _unknown, ...unknown } = context(handle, 'reference');
    for (const unestablished of [
      context(handle, 'reference', { ...unreachable, establishedCacheState: 'warm' }),
      { ...unknown, ...unreachable },
    ]) {
      expect(await phase(unestablished)).toEqual({
        status: 'not-run',
        reason: REFERENCE_NOT_ESTABLISHED,
      });
    }
    expect(await readdir(storeDir)).toHaveLength(1);
    const saved = await loadReference(storeDir, {
      recipeId: 'fake-engine',
      modelSha256: MODEL_SHA,
      ctx: 32768,
      promptSha256: PARITY_PROMPT_SHA256,
    });
    expect(saved?.recordId).toBe(REFERENCE_ID);
  });

  it('an unreachable engine is a reason, not a crash', async () => {
    const storeDir = join(dir, 'unreachable');
    const handle = await engine({ seed: 7 });
    await seedReference(storeDir, handle);
    const outcome = await createParityPhase({ storeDir, requestTimeoutMs: 2000 })(
      context(handle, 'cold', { apiBase: 'http://127.0.0.1:1/v1' }),
    );
    expect(outcome.status).toBe('not-run');
    expect(outcome.status === 'not-run' && outcome.reason).toMatch(/^parity: /);
  });
});

/** Opens "recipes" as FakeEngine child processes. */
function fakeOpener(options: FakeEngineOptions): OpenEngine {
  return () =>
    Promise.resolve({
      recipeId: 'fake-engine',
      version: '0.0.0-fake',
      build: { recipeSha256: MODEL_SHA, executableSha256: MODEL_SHA, scripts: [], argv: [] },
      basePath: '/v1',
      logprobs: true,
      async launch(values) {
        const engineOptions = { ...FAST, ...options, ctx: values.ctx };
        const handle = await startFakeEngine(engineOptions, { spawn });
        return {
          baseUrl: handle.url,
          pid: handle.pid,
          argv: ['node', FAKE_ENGINE_BIN, ...fakeEngineArgs(engineOptions)],
          stop: () => handle.stop(),
        };
      },
    });
}

/** A cache phase that reaches whatever state is asked for, without touching the host. */
const establishedCache: CachePhase = (context) =>
  Promise.resolve({
    status: 'done',
    report: {
      cache: {
        state: context.cacheState,
        residencyBeforePct: context.cacheState === 'reference' ? 100 : 0,
        method: 'none',
      },
      enforcement: { mode: 'unenforced', freeBytes: context.freeBytes },
    },
  });

function collaborators(storeDir: string, options: FakeEngineOptions): BenchCollaborators {
  return {
    ...defaultCollaborators(),
    openEngine: fakeOpener(options),
    probeHost: () => Promise.resolve(HOST),
    probeThermal: () => Promise.resolve('nominal'),
    freeMemory: () => 12 * 2 ** 30,
    loadAvg1: () => 0,
    sampler: seriesSampler({
      source: 'footprint',
      residency: 'vmtouch',
      hz: 10,
      peakCp6Bytes: 1025,
      quality: {
        polls: 2,
        residentPolls: 2,
        missingSamples: 0,
        maxGapMs: 100,
        requestedHz: 10,
        ballastVerified: null,
      },
      samples: [0, 100].map((tMs) => ({
        tMs,
        footprintBytes: 1,
        modelResidentBytes: 1024,
        compressedBytes: 0,
        swapUsedBytes: 0,
        pressure: 'normal',
      })),
    }),
    home: dir,
    // The default is the machine-wide `~/.memfit/bench.lock`; a test never takes that one.
    lockPath: join(dir, 'bench.lock'),
    warn: () => undefined,

    cache: establishedCache,
    parity: createParityPhase({ storeDir }),
  };
}

function benchFlags(out: string, extra: Partial<BenchFlags>): BenchFlags {
  return {
    recipe: join(dir, 'fake.json'),
    model,
    ctx: 32768,
    reps: 1,
    parity: false,
    out,
    workloads: ['decode-8k'],
    ...extra,
  };
}

describe('parity in the runner', () => {
  it('a reference run seals the reference; a later run reports its record id', async () => {
    const storeDir = join(dir, 'runner-store');
    const first = await runBench(
      {
        flags: benchFlags(join(dir, 'runner-ref'), { parity: true, cache: 'reference' }),
        command: ['memfit', 'bench', '--parity'],
      },
      collaborators(storeDir, { seed: 3 }),
    );
    const referenceRecord = first.records[0];
    expect(referenceRecord?.parity).toMatchObject({
      mode: 'bit-exact',
      referenceRecordId: SELF_REFERENCE,
      pass: true,
    });
    expect(await readdir(storeDir)).toHaveLength(1);

    const second = await runBench(
      {
        flags: benchFlags(join(dir, 'runner-cold'), { parity: true, cache: 'cold' }),
        command: ['memfit', 'bench', '--parity'],
      },
      collaborators(storeDir, { seed: 3, divergeAt: 40 }),
    );
    const record = second.records[0];
    expect(benchRecordSchema.safeParse(record).success).toBe(true);
    expect(record?.parity?.referenceRecordId).toBe(referenceRecord?.id);
    expect(record?.parity?.agreementTokens).toBe(40);
    expect(record?.validity['reasons']).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^parity/)]),
    );
  });

  it('a reference run that did not reach the reference state saves no reference', async () => {
    const storeDir = join(dir, 'runner-unestablished-store');
    const first = await runBench(
      {
        flags: benchFlags(join(dir, 'runner-unestablished-ref'), {
          parity: true,
          cache: 'reference',
        }),
        command: ['memfit', 'bench', '--parity'],
      },
      collaborators(storeDir, { seed: 3 }),
    );
    const referenceRecord = first.records[0];
    if (referenceRecord === undefined) throw new Error('no record');

    // The real cache phase on a host without vmtouch (HOST): `reference` cannot be verified.
    for (const cache of [
      createCachePhase({ run: refusingRun, ballast: () => fakeBallastTools() }),
      (): ReturnType<CachePhase> =>
        Promise.resolve({ status: 'not-run', reason: 'cache: not run' }),
    ]) {
      const run = await runBench(
        {
          flags: benchFlags(join(dir, 'runner-unestablished'), {
            parity: true,
            cache: 'reference',
          }),
          command: ['memfit', 'bench', '--parity'],
        },
        { ...collaborators(storeDir, { seed: 4 }), cache },
      );
      const record = run.records[0];
      expect(record?.parity).toBeUndefined();
      expect(record?.validity.status).toBe('INVALID');
      expect(record?.validity['reasons']).toEqual(
        expect.arrayContaining([expect.stringMatching(/^cache: /), REFERENCE_NOT_ESTABLISHED]),
      );
    }

    expect(await readdir(storeDir)).toHaveLength(1);
    const saved = await loadReference(storeDir, {
      recipeId: 'fake-engine',
      modelSha256: referenceRecord.model.sha256,
      ctx: 32768,
      promptSha256: PARITY_PROMPT_SHA256,
    });
    expect(saved?.recordId).toBe(referenceRecord.id);
  });

  it('without --parity the comparison is not called and adds no field or reason', async () => {
    let called = false;
    const run = await runBench(
      { flags: benchFlags(join(dir, 'runner-off'), {}), command: ['memfit', 'bench'] },
      {
        ...collaborators(join(dir, 'runner-off-store'), { seed: 3 }),
        parity: () => {
          called = true;
          return Promise.resolve({ status: 'not-run', reason: 'parity: should not run' });
        },
      },
    );
    const record = run.records[0];
    expect(called).toBe(false);
    expect(record).toBeDefined();
    expect(record && 'parity' in record).toBe(false);
    expect(JSON.stringify(record?.validity)).not.toContain('parity');
  });

  it('with --parity but no reference the record carries the reason', async () => {
    const run = await runBench(
      {
        flags: benchFlags(join(dir, 'runner-missing'), { parity: true, cache: 'cold' }),
        command: ['memfit', 'bench', '--parity'],
      },
      collaborators(join(dir, 'runner-missing-store'), { seed: 3 }),
    );
    const record = run.records[0];
    expect(record?.parity).toBeUndefined();
    expect(record?.validity['reasons']).toEqual(
      expect.arrayContaining([expect.stringMatching(/^parity: no reference for fake-engine/)]),
    );
  });
});

it(
  'preserves the active reference on invalid, capped or unknown builds and archives on replacement',
  async () => {
    const storeDir = join(dir, 'history-test');
    const defaults = collaborators(storeDir, { seed: 7 });
    const run = async (
      overrides: Partial<BenchCollaborators> = {},
      extra: Partial<BenchFlags> = {},
    ) => {
      const result = await runBench(
        {
          flags: benchFlags(join(dir, 'history-rows'), {
            parity: true,
            cache: 'reference',
            ...extra,
          }),
          command: ['memfit', 'bench'],
        },
        { ...defaults, ...overrides },
      );
      return result.records[0]!;
    };
    const initial = await run();
    expect(initial.validity.status).toBe('valid');
    const key = {
      recipeId: initial.engine.recipeId,
      modelSha256: initial.model.sha256,
      ctx: 32768,
      promptSha256: PARITY_PROMPT_SHA256,
    };
    const unknown: OpenEngine = async (path) => ({
      ...(await defaults.openEngine(path)),
      version: null,
    });
    const incompatible: OpenEngine = async (path) => ({
      ...(await defaults.openEngine(path)),
      version: 'another-build',
    });
    for (const rejected of [
      await run({ probeThermal: async () => 'warning-1' }),
      await run({ openEngine: unknown }),
      await run({}, { capMib: 8192 }),
      await run({ openEngine: incompatible }, { cache: 'warm' }),
    ])
      expect(rejected.validity.status).toBe('INVALID');
    expect((await loadReference(storeDir, key))?.recordId).toBe(initial.id);
    expect(await readdir(storeDir)).toHaveLength(1);
    const replacement = await run();
    expect((await loadReference(storeDir, key))?.recordId).toBe(replacement.id);
    const history = join(storeDir, 'history');
    const archive = join(history, (await readdir(history))[0]!);
    const file = join(archive, (await readdir(archive))[0]!);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ recordId: initial.id });
  },
  within(20000),
);
