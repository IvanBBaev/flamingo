import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { benchRecordSchema, canonicalSha256, verifySeal, type HostReport } from '@memfit/contracts';
import {
  fakeEngineArgs,
  FAKE_ENGINE_BIN,
  FAKE_ENGINE_RECIPE,
  startFakeEngine,
  type FakeEngineOptions,
} from '@memfit/engine-fake';
import { loadRecipe } from '@memfit/recipes';
import type { CachePhase } from '../phases/cache/index.ts';
import { dryRun } from '../runner/dry-run.ts';
import { configuration } from '../runner/identity.ts';
import {
  defaultCollaborators,
  runBench,
  type BenchCollaborators,
  type BenchFlags,
  type OpenEngine,
} from '../runner/index.ts';
import { matrixSchema } from '../runner/matrix.ts';
import { fakeSampler } from '../sampling/index.ts';
import {
  DEFAULT_WORKLOADS,
  measuredBand,
  promptTarget,
  workloadPrompts,
  WORKLOADS,
  type WorkloadName,
} from './index.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

/** The workloads that only run when they are named (P0-43), with context, target and metric. */
const BY_NAME = [
  ['prefill-cold-4k', 4096, 4031, 'prefill', 'tok/s', 'cold'],
  ['prefill-cold-16k', 16384, 16319, 'prefill', 'tok/s', 'cold'],
  ['ttft-warm-8k', 8192, 8127, 'ttft', 'ms', 'warm'],
  ['ttft-warm-32k', 32768, 32703, 'ttft', 'ms', 'warm'],
] as const satisfies readonly (readonly [WorkloadName, ...unknown[]])[];
const NAMES = BY_NAME.map(([name]) => name);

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
  dir = await mkdtemp(join(tmpdir(), 'memfit-by-name-'));
  model = join(dir, 'dummy-Q4_K_M.gguf');
  await writeFile(model, 'not a real model');
});
afterAll(() => rm(dir, { recursive: true, force: true }));
afterEach(() => {
  vi.restoreAllMocks();
});

/** FakeEngine child processes with known build digests. */
function fakeOpener(options: FakeEngineOptions = {}): OpenEngine {
  return () =>
    Promise.resolve({
      recipeId: 'fake-engine',
      version: '0.0.0-fake',
      build: { recipeSha256: DIGEST, executableSha256: DIGEST, scripts: [], argv: [] },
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

const cache: CachePhase = async (context) => ({
  status: 'done',
  report: {
    cache: { state: context.cacheState, residencyBeforePct: null, method: 'none' },
    enforcement: { mode: 'unenforced', freeBytes: context.freeBytes },
  },
});

function collaborators(openEngine: OpenEngine = fakeOpener()): BenchCollaborators {
  return {
    ...defaultCollaborators(),
    openEngine,
    probeHost: () => Promise.resolve(HOST),
    probeThermal: () => Promise.resolve('nominal'),
    loadAvg1: () => 0,
    sampler: fakeSampler,
    home: dir,
    lockPath: join(dir, 'bench.lock'),
    warn: () => undefined,
    cache,
  };
}

function flags(out: string, extra: Partial<BenchFlags> = {}): BenchFlags {
  return {
    recipe: join(dir, 'fake.json'),
    model,
    ctx: 32768,
    reps: 1,
    parity: false,
    out: join(dir, out),
    ...extra,
  };
}

/** Every chat request: its label, and the body as sent. */
function logRequests(): { label: string; body: string }[] {
  const log: { label: string; body: string }[] = [];
  const original = globalThis.fetch.bind(globalThis);
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    if (init?.method === 'POST' && typeof init.body === 'string') {
      const body = JSON.parse(init.body) as { messages: { content: string }[] };
      log.push({ label: body.messages[0]?.content.split(/\s/)[0] ?? '', body: init.body });
    }
    return original(input, init);
  });
  return log;
}

describe('a run without --workload', () => {
  it('AC2: sends the requests it sent before the named workloads existed', async () => {
    const log = logRequests();
    const run = await runBench({ flags: flags('default'), command: ['m'] }, collaborators());
    expect(run.records.map((r) => r.workload.name)).toEqual(DEFAULT_WORKLOADS);
    expect(log.map(({ label }) => label)).toEqual([
      'memfit-size-a',
      'memfit-size-b',
      'decode-8k-size',
      'decode-32k-size',
      'prefill-cold-12k-size',
      'ttft-warm-16k-size',
      'decode-8k-warmup',
      'decode-8k-r1',
      'decode-32k-warmup',
      'decode-32k-r1',
      'prefill-cold-12k-r1',
      'ttft-warm-16k-warmup',
      'ttft-warm-16k-r1',
      'sustained-warmup',
      'sustained-r1',
    ]);
    // Pinned from the commit before P0-43: the bodies of those requests, in order.
    expect(canonicalSha256(log.map(({ body }) => body))).toBe(
      '62466391d0be53ce8ab861698cbaba30e8e6ee204f903ced20650e12cde8ec12',
    );
  }, 60_000);

  it('AC2: keeps the configuration of each default workload', async () => {
    const session = await fakeOpener()('');
    const configurations = DEFAULT_WORKLOADS.map((name) =>
      configuration(flags('id', { reps: 3 }), session, HOST, DIGEST, name),
    );
    // Pinned from the commit before P0-43, when the method was bench/3: nothing else changed.
    const before = configurations.map(({ id: _, ...fields }) => [
      fields.workload,
      canonicalSha256({ ...fields, method: 'bench/3' }),
    ]);
    expect(before).toEqual([
      ['decode-8k', '15350338f07a5f9964842284eab15f4ab4ada4325aa973923bb8831053ad04c7'],
      ['decode-32k', '2e45610196a8f29cd06cfcd37004609f0b63e840ef9fa655287df6ec76221416'],
      ['prefill-cold-12k', '34829c9ca6e483b2f206048a734a0c8fc76110ec0a9299e7e3fba27995f60e5e'],
      ['ttft-warm-16k', '662e99a2a128b10c3c8a2f9bc1a60a803b37e1722add5516c34a4e73573327ab'],
      ['sustained', 'c2a3ec7e2f5f11fc48993ba11dab45275d92b60fc49bbae0a71cf677a5c5316d'],
    ]);
    // Pinned under bench/4. A new method version changes them.
    expect(configurations.map(({ workload, id }) => [workload, id])).toEqual([
      ['decode-8k', 'cf6836ae125dbe8e571602fa3887bc4e2aeef134302ee1a3741e253ee1b5899c'],
      ['decode-32k', 'e6afeffd37eb976cde50ca0c4989c038bcd0ae2f6c72f888a5623247e326294f'],
      ['prefill-cold-12k', '5a2011f16cf299028997cc98b942bac512aa20949726957f1fae1b301b2d2589'],
      ['ttft-warm-16k', 'af342b8649967b0f2da8acbad91f9dd8018cbb31c2c848173dad7b04dc41a5ff'],
      ['sustained', 'b391e5a34d507e947e3a2074037afad60e4877f7fdc2b9cb6d0b88831dfa71a3'],
    ]);
  });
});

describe('a workload that runs by name', () => {
  it.each(BY_NAME)(
    'AC1: %s runs at a context of %i and leaves a valid record',
    async (name, ctx, target, metric, unit, cacheState) => {
      expect(DEFAULT_WORKLOADS).not.toContain(name);
      expect(WORKLOADS[name]).toMatchObject({ nominalCtx: ctx, maxTokens: 1, metric });
      const run = await runBench(
        { flags: flags(`fits-${name}`, { ctx, workloads: [name] }), command: ['m'] },
        collaborators(),
      );
      expect(run.skipped).toEqual([]);
      expect(run.records).toHaveLength(1);
      const record = benchRecordSchema.parse(run.records[0]);
      expect(verifySeal(record, { omit: ['createdAt'] })).toEqual({ idOk: true, hashOk: true });
      expect(record.workload.name).toBe(name);
      expect(record.results.unit).toBe(unit);
      expect(record.cache.state).toBe(cacheState);
      expect(record.workload.prompt).toMatchObject({ nominalCtx: ctx, target });
      const band = measuredBand(target);
      expect(record.workload.prompt?.tokensMin).toBeGreaterThanOrEqual(band.min);
      expect(record.workload.prompt?.tokensMax).toBeLessThanOrEqual(band.max);
    },
    within(30_000),
  );

  it.each(BY_NAME)(
    'AC1: %s is skipped one token below a context of %i',
    async (name, ctx) => {
      const run = await runBench(
        {
          flags: flags(`skip-${name}`, { ctx: ctx - 1, workloads: [name, 'sustained'] }),
          command: ['m'],
        },
        collaborators(),
      );
      expect(run.skipped).toEqual([name]);
      expect(run.records.map((record) => record.workload.name)).toEqual(['sustained']);
    },
    within(30_000),
  );

  it.each(NAMES)('%s has no prompts that share more than the start of their label', (name) => {
    // At one word per token the prompts are longest, so they repeat the corpus most often.
    const words = promptTarget(WORKLOADS[name])!;
    const { warmup, reps } = workloadPrompts(WORKLOADS[name], 12, 'warm', 0, words);
    const prompts = [warmup!, ...reps];
    const limit = `${name}-r12`.length;
    expect(new Set(prompts.map((prompt) => prompt.slice(0, limit))).size).toBe(prompts.length);
  });

  it('AC3: is accepted in a matrix cell and estimated by the dry run', async () => {
    const cell = { recipe: 'r.json', model: 'm.gguf', ctx: 32768, workloads: NAMES };
    const matrix = matrixSchema.parse({ out: 'out', cells: [cell] });
    expect(matrix.cells[0]?.workloads).toEqual(NAMES);

    const named = flags('dry', { workloads: NAMES });
    const run = await runBench({ flags: named, command: ['m'] }, collaborators());
    expect(run.records.map((record) => record.workload.name)).toEqual(NAMES);
    const plan = await dryRun(named, collaborators(), {
      loadRecipe: () => loadRecipe(FAKE_ENGINE_RECIPE),
      executable: () => Promise.resolve(true),
      probeVersion: () => Promise.resolve('1.0'),
      port: () => Promise.resolve(9001),
      records: () => Promise.resolve([...run.records]),
      orphans: () => Promise.resolve([]),
      ballast: () => {
        throw new Error('no ballast');
      },
    });
    expect(plan.sizing).toEqual({
      workloads: NAMES,
      estimateMs: run.records[0]!.timing.sizingMs,
    });
    expect(plan.workloads.map(({ name }) => name)).toEqual(NAMES);
    for (const workload of plan.workloads) expect(workload.estimateMs).toBeGreaterThan(0);
  }, 60_000);
});
