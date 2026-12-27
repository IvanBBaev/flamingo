import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  benchRecordSchema,
  BENCH_RECORD_ID_OMIT,
  verifySeal,
  type BenchRecord,
  type HostReport,
} from '@memfit/contracts';
import { loadRecipe } from '@memfit/recipes';
import {
  fakeEngineArgs,
  FAKE_ENGINE_BIN,
  FAKE_ENGINE_RECIPE,
  startFakeEngine,
  type FakeEngineOptions,
} from '@memfit/engine-fake';
import { createCachePhase, type CachePhase } from '../phases/cache/index.ts';
import { assertComparable } from '../phases/validity/index.ts';
import { buildRecord } from '../record/index.ts';
import { fakeSampler } from '../sampling/index.ts';
import { measuredBand } from '../workloads/index.ts';
import { CALIBRATION_LABELS, PROMPT_SIZE_UNVERIFIED, SIZING } from '../workloads/sizing.ts';
import { dryRun } from './dry-run.ts';
import {
  defaultCollaborators,
  runBench,
  runLocked,
  type BenchCollaborators,
  type BenchFlags,
  type OpenEngine,
  type SizeCache,
} from './index.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
/** A named test limit, wider when the host has more runnable work than cores. */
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
  tools: { footprint: true, vmtouch: '/fake/vmtouch', llamaServer: null },
};
const DIGEST = 'a'.repeat(64);
const FAST = { decodeRate: 50_000, prefillRate: 2_000_000 } as const;

let dir = '';
let model = '';
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-sizing-'));
  model = join(dir, 'dummy-Q4_K_M.gguf');
  await writeFile(model, 'not a real model');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** FakeEngine child processes with known build digests; every launch and stop is logged. */
function fakeOpener(options: FakeEngineOptions, events: string[] = []): OpenEngine {
  return () =>
    Promise.resolve({
      recipeId: 'fake-engine',
      version: '0.0.0-fake',
      build: { recipeSha256: DIGEST, executableSha256: DIGEST, scripts: [], argv: [] },
      basePath: '/v1',
      logprobs: true,
      async launch(values) {
        events.push('launch');
        const engineOptions = { ...FAST, ...options, ctx: values.ctx };
        const handle = await startFakeEngine(engineOptions, { spawn });
        return {
          baseUrl: handle.url,
          pid: handle.pid,
          argv: ['node', FAKE_ENGINE_BIN, ...fakeEngineArgs(engineOptions)],
          async stop() {
            events.push('stop');
            await handle.stop();
          },
        };
      },
    });
}

/** Logs the first word (the request label) of every chat request. */
function logRequests(events: string[]): void {
  const original = globalThis.fetch.bind(globalThis);
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    if (init?.method === 'POST' && typeof init.body === 'string') {
      const body = JSON.parse(init.body) as { messages: { content: string }[] };
      events.push(`request ${body.messages[0]?.content.split(' ')[0] ?? ''}`);
    }
    return original(input, init);
  });
}

function flags(out: string, extra: Partial<BenchFlags> = {}): BenchFlags {
  return {
    recipe: join(dir, 'fake.json'),
    model,
    ctx: 8192,
    reps: 3,
    parity: false,
    out: join(dir, out),
    workloads: ['decode-8k'],
    ...extra,
  };
}

const unenforced: CachePhase = async (context) => ({
  status: 'done',
  report: {
    cache: { state: context.cacheState, residencyBeforePct: null, method: 'none' },
    enforcement: { mode: 'unenforced', freeBytes: context.freeBytes },
  },
});

function collaborators(overrides: Partial<BenchCollaborators>): BenchCollaborators {
  return {
    ...defaultCollaborators(),
    probeHost: () => Promise.resolve(HOST),
    probeThermal: () => Promise.resolve('nominal'),
    loadAvg1: () => 0,
    sampler: fakeSampler,
    home: dir,
    lockPath: join(dir, 'bench.lock'),
    warn: () => undefined,
    cache: unenforced,
    ...overrides,
  };
}

const sizeReasons = (record: BenchRecord | undefined) =>
  (record?.validity.reasons ?? []).filter((reason) => reason.startsWith('prompt size'));

describe('sizing pass in the runner', () => {
  it(
    'AC1: decode-8k at 1.3 tokens per word and 21 template tokens runs at --ctx 8192 inside the band',
    async () => {
      const events: string[] = [];
      logRequests(events);
      const run = await runBench(
        { flags: flags('ac1'), command: ['memfit', 'bench'] },
        collaborators({
          openEngine: fakeOpener({ tokensPerWord: 1.3, templateTokens: 21 }, events),
        }),
      );
      expect(run.skipped).toEqual([]);
      const record = run.records[0]!;
      const band = measuredBand(7872);
      expect(record.workload.prompt).toEqual({
        nominalCtx: 8192,
        target: 7872,
        tokensMin: expect.any(Number) as number,
        tokensMax: expect.any(Number) as number,
      });
      expect(record.workload.prompt!.tokensMin).toBeGreaterThanOrEqual(band.min);
      expect(record.workload.prompt!.tokensMax).toBeLessThanOrEqual(band.max);
      expect(record.configuration).toMatchObject({ method: 'bench/3', promptTarget: 7872 });
      expect(sizeReasons(record)).toEqual([]);
      expect(record.timing.sizingMs).toBeGreaterThan(0);
      expect(record.results.perRep).toHaveLength(3);
      // Sizing pass in its own engine session, then the measured session.
      expect(events).toEqual([
        'launch',
        ...CALIBRATION_LABELS.map((label) => `request ${label}`),
        'request decode-8k-size',
        'stop',
        'launch',
        'request decode-8k-warmup',
        'request decode-8k-r1',
        'request decode-8k-r2',
        'request decode-8k-r3',
        'stop',
      ]);
    },
    within(30_000),
  );

  it(
    'AC2: the irregular tokenizer converges within the request limit',
    async () => {
      const events: string[] = [];
      logRequests(events);
      const run = await runBench(
        { flags: flags('ac2', { reps: 1 }), command: ['memfit', 'bench'] },
        collaborators({ openEngine: fakeOpener({ tokenizer: 'irregular' }) }),
      );
      const sizing = events.filter((event) => event === 'request decode-8k-size');
      expect(sizing.length).toBeGreaterThan(1);
      expect(sizing.length).toBeLessThanOrEqual(SIZING.maxRequests);
      expect(sizeReasons(run.records[0])).toEqual([]);
      const prompt = run.records[0]!.workload.prompt!;
      expect(prompt.tokensMax).toBeLessThanOrEqual(prompt.target!);
    },
    within(30_000),
  );

  it(
    'AC3: without prompt usage the size falls back and the record is INVALID',
    async () => {
      const run = await runBench(
        { flags: flags('ac3', { reps: 1 }), command: ['memfit', 'bench'] },
        collaborators({ openEngine: fakeOpener({ usage: 'no-prompt' }) }),
      );
      const record = run.records[0]!;
      expect(record.validity.status).toBe('INVALID');
      expect(sizeReasons(record)).toEqual([PROMPT_SIZE_UNVERIFIED]);
      expect(record.workload.prompt).toEqual({
        nominalCtx: 8192,
        target: 7872,
        tokensMin: null,
        tokensMax: null,
      });
      // One word per token: the FakeEngine word tokenizer then sends exactly the target.
      expect(record.results.perRep).toHaveLength(1);
    },
    within(30_000),
  );

  it(
    'AC4: the record round-trips and a different target is refused in strict mode',
    async () => {
      const run = await runBench(
        { flags: flags('ac4', { reps: 1 }), command: ['memfit', 'bench'] },
        collaborators({ openEngine: fakeOpener({}) }),
      );
      const record = run.records[0]!;
      const parsed = benchRecordSchema.parse(JSON.parse(JSON.stringify(record)));
      expect(parsed).toEqual(record);
      expect(verifySeal(parsed, { omit: BENCH_RECORD_ID_OMIT })).toMatchObject({
        hashOk: true,
        idOk: true,
      });
      const { schema: _s, id: _i, hash: _h, ...input } = record;
      const other = buildRecord({
        ...input,
        executionId: '00000000-0000-4000-8000-000000000000',
        workload: { ...input.workload, prompt: { ...input.workload.prompt!, target: 7000 } },
      });
      expect(() => assertComparable(record, record, 'diff')).not.toThrow();
      expect(() => assertComparable(record, other, 'diff')).toThrow(/differ in target/);
    },
    within(30_000),
  );

  it(
    'AC5: a cold workload sizes first, then evicts, verifies residency and measures',
    async () => {
      const events: string[] = [];
      logRequests(events);
      await runBench(
        {
          flags: flags('ac5', { ctx: 12288, reps: 1, workloads: ['prefill-cold-12k'] }),
          command: ['memfit', 'bench'],
        },
        collaborators({
          openEngine: fakeOpener({}, events),
          cache: createCachePhase({
            run: async (_, args) => {
              events.push(args.includes('-e') ? 'evict' : 'residency');
              return { status: 'ok', stdout: 'Resident Pages: 0/100', detail: '' };
            },
          }),
        }),
      );
      expect(events).toEqual([
        'launch',
        ...CALIBRATION_LABELS.map((label) => `request ${label}`),
        'request prefill-cold-12k-size',
        'stop',
        'evict',
        'residency',
        'launch',
        'request prefill-cold-12k-r1',
        'stop',
      ]);
    },
    within(30_000),
  );

  it(
    'sends no sizing request for sustained and records no target',
    async () => {
      const events: string[] = [];
      const run = await runBench(
        { flags: flags('sustained', { reps: 1, workloads: ['sustained'] }), command: ['m'] },
        collaborators({ openEngine: fakeOpener({}, events) }),
      );
      expect(events).toEqual(['launch', 'stop']);
      const record = run.records[0]!;
      expect(record.workload.prompt).toMatchObject({ nominalCtx: null, target: null });
      expect(record.configuration?.promptTarget).toBeNull();
      expect(record.timing.sizingMs).toBeUndefined();
    },
    within(30_000),
  );

  it(
    'reuses the sizes of the same recipe, executable and model digests',
    async () => {
      const events: string[] = [];
      const cache: SizeCache = new Map();
      const c = collaborators({ openEngine: fakeOpener({}, events) });
      const options = (out: string, ctx: number) => ({
        flags: flags(out, { reps: 1, ctx }),
        command: ['m'],
      });
      const first = await runLocked(options('reuse-1', 8192), c, undefined, cache);
      const second = await runLocked(options('reuse-2', 16384), c, undefined, cache);
      // Sizing and measured session, then the measured session alone.
      expect(events).toEqual(['launch', 'stop', 'launch', 'stop', 'launch', 'stop']);
      expect(cache.size).toBe(1);
      expect(first.records[0]?.timing.sizingMs).toBeGreaterThan(0);
      expect(second.records[0]?.timing.sizingMs).toBeUndefined();
      expect(second.records[0]?.workload.promptSha256).toBe(
        first.records[0]?.workload.promptSha256,
      );
    },
    within(30_000),
  );

  it(
    '--dry-run counts the sizing pass from an earlier record of the model',
    async () => {
      const run = await runBench(
        { flags: flags('dry', { reps: 1 }), command: ['m'] },
        collaborators({ openEngine: fakeOpener({}) }),
      );
      const sizingMs = run.records[0]!.timing.sizingMs!;
      const tools = {
        loadRecipe: () => loadRecipe(FAKE_ENGINE_RECIPE),
        executable: async () => true,
        probeVersion: async () => '1.0',
        port: async () => 9001,
        records: async () => [...run.records],
        orphans: async () => [],
        ballast: () => {
          throw new Error('no ballast');
        },
      };
      const plan = await dryRun(flags('dry', { reps: 1 }), collaborators({}), tools);
      expect(plan.sizing).toEqual({ workloads: ['decode-8k'], estimateMs: sizingMs });
      const fresh = await dryRun(flags('dry', { reps: 1 }), collaborators({}), {
        ...tools,
        records: async () => [],
      });
      expect(fresh.sizing).toEqual({ workloads: ['decode-8k'], estimateMs: null });
      const none = await dryRun(
        flags('dry', { ctx: 2048, workloads: ['sustained'] }),
        collaborators({}),
        tools,
      );
      expect(none.sizing).toEqual({ workloads: [], estimateMs: 0 });
    },
    within(30_000),
  );
});
