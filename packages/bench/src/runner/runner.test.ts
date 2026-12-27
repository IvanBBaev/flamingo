import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { benchRecordSchema, verifySeal, type HostReport } from '@memfit/contracts';
import {
  fakeEngineArgs,
  FAKE_ENGINE_BIN,
  startFakeEngine,
  type FakeEngineOptions,
} from '@memfit/engine-fake';
import { fakeBallastTools, refusingRun } from '../phases/cache/fakes.ts';
import { realSweepTools, sweepOrphanedBallast } from '../phases/cache/sweep.ts';
import { createCachePhase, type CachePhase } from '../phases/cache/index.ts';
import type { ParityPhase } from '../phases/parity/index.ts';
import { describeModel } from '../record/index.ts';
import { fakeSampler, type Sampler } from '../sampling/index.ts';
import { promptTarget, WORKLOADS, type WorkloadName } from '../workloads/index.ts';
import {
  defaultCollaborators,
  runBench,
  type BenchCollaborators,
  type BenchFlags,
  type OpenEngine,
} from './index.ts';

// Several whole runs in one test. A timeout given here replaces the load-aware one of
// vitest.config.ts, so it widens on a loaded host in the same way.
const RUN_TIMEOUT_MS = (loadavg()[0] ?? 0) > availableParallelism() ? 180_000 : 30_000;

/** HostReport as in data-contracts §3.5. */
const HOST: HostReport = {
  schema: 'memfit.host-report/0',
  chip: 'Apple M5',
  cores: { perf: 4, eff: 6, gpu: 10 },
  memBytes: 24 * 2 ** 30,
  wireLimitBytes: 18 * 2 ** 30,
  swapUsedBytes: 512 * 2 ** 20,
  macos: '26.1',
  power: 'ac',
  thermal: 'nominal',
  diskFreeBytes: 200 * 2 ** 30,
  macClass: 'M5-24GB',
  engines: [],
  tools: { footprint: true, vmtouch: null, llamaServer: null },
};

let dir = '';
let model = '';
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-runner-'));
  model = join(dir, 'dummy-Q4_K_M.gguf');
  await writeFile(model, 'not a real model');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Opens "recipes" as FakeEngine child processes with the given rates. */
function fakeOpener(options: FakeEngineOptions, calls: string[] = []): OpenEngine {
  return (recipePath) =>
    Promise.resolve({
      recipeId: 'fake-engine',
      version: '0.0.0-fake',
      basePath: '/v1',
      logprobs: true,
      async launch(values) {
        calls.push(`launch ${recipePath.endsWith('fake.json')}`);
        const engineOptions = { ...options, ctx: values.ctx };
        const handle = await startFakeEngine(engineOptions, { spawn });
        return {
          baseUrl: handle.url,
          pid: handle.pid,
          // Fixed argv (no port) so identical runs give identical records.
          argv: ['node', FAKE_ENGINE_BIN, ...fakeEngineArgs(engineOptions)],
          async stop() {
            calls.push('stop');
            await handle.stop();
          },
        };
      },
    });
}

function flags(out: string, extra: Partial<BenchFlags> = {}): BenchFlags {
  return {
    recipe: join(dir, 'fake.json'),
    model,
    ctx: 32768,
    reps: 3,
    parity: false,
    out,
    ...extra,
  };
}

function collaborators(overrides: Partial<BenchCollaborators>): BenchCollaborators {
  return {
    ...defaultCollaborators(),
    openEngine: fakeOpener({}),
    probeHost: () => Promise.resolve(HOST),
    probeThermal: () => Promise.resolve('nominal'),
    loadAvg1: () => 0,
    sampler: fakeSampler,
    home: dir,
    lockPath: join(dir, 'bench.lock'),
    warn: () => undefined,
    cache: createCachePhase({ run: refusingRun, ballast: () => fakeBallastTools() }),
    ...overrides,
  };
}

/** Stands in for the cache phase so the order test does not depend on the host's tools. */
const notRunCache: CachePhase = () =>
  Promise.resolve({ status: 'not-run', reason: 'cache: not run' });

/** Stands in for the parity phase so the order test does not depend on a reference store. */
const notRunParity: ParityPhase = () =>
  Promise.resolve({ status: 'not-run', reason: 'parity: not run' });

const DECODE = 1000;
const PREFILL = 50_000;

/**
 * Real-timer checks against FakeEngine's scripted rates hold within 5 % on a quiet host. With
 * more runnable work than cores the scheduler, not the code under test, sets the timing (the
 * product calls a run on such a host INVALID), so there only a gross error is caught: a wrong
 * unit or a missing factor. The arithmetic itself is tested without timers in
 * `packages/bench/src/workloads/workloads.test.ts`.
 */
function offTarget(measured: number, target: number): boolean {
  const loaded = (loadavg()[0] ?? 0) > availableParallelism();
  return loaded
    ? !(measured > target / 3 && measured < target * 3)
    : !(Math.abs(measured - target) / target < 0.05);
}

describe('runner', () => {
  // Timing assertion: a loaded host (other builds, other sessions) can delay a single run, so
  // it gets two retries; a real rate bug still fails all three attempts.
  let ac1Attempt = 0;
  it(
    'AC1: measures every workload within 5 % of the FakeEngine rates',
    { retry: 2, timeout: 60_000 },
    async () => {
      ac1Attempt += 1;
      const out = join(dir, `ac1-${ac1Attempt}`);
      const run = await runBench(
        { flags: flags(out), command: ['memfit', 'bench', '--model', model] },
        collaborators({ openEngine: fakeOpener({ decodeRate: DECODE, prefillRate: PREFILL }) }),
      );
      expect(run.skipped).toEqual([]);
      expect(run.records.map((record) => record.workload.name)).toEqual([
        'decode-8k',
        'decode-32k',
        'prefill-cold-12k',
        'ttft-warm-16k',
        'sustained',
      ]);
      const expected: Partial<Record<WorkloadName, number>> = {
        'decode-8k': DECODE,
        'decode-32k': DECODE,
        'prefill-cold-12k': PREFILL,
        'ttft-warm-16k': ((promptTarget(WORKLOADS['ttft-warm-16k']) ?? 0) / PREFILL) * 1000,
        sustained: DECODE,
      };
      for (const record of run.records) {
        expect(benchRecordSchema.safeParse(record).success).toBe(true);
        expect(verifySeal(record, { omit: ['createdAt'] })).toEqual({ idOk: true, hashOk: true });
        const target = expected[record.workload.name] ?? NaN;
        expect(
          offTarget(record.results.median, target),
          `${record.workload.name} median ${record.results.median} against ${target}`,
        ).toBe(false);
        expect(record.results.perRep).toHaveLength(3);
        expect(record.labels).toContain('phase0');
        expect(record.command).toEqual(['memfit', 'bench', '--model', '~/dummy-Q4_K_M.gguf']);
        expect(record.model.quant).toBe('unknown');
      }
      const files = await readdir(out);
      expect(files.sort()).toEqual(run.records.map((record) => `${record.id}.json`).sort());
      const first = run.records[0];
      if (first === undefined) throw new Error('no record');
      expect(JSON.parse(await readFile(join(out, `${first.id}.json`), 'utf8'))).toEqual(first);
    },
  );

  it(
    'AC2: identical inputs share a configuration across independent executions',
    async () => {
      const stepClock = (): (() => number) => {
        let t = 0;
        return () => (t += 1);
      };
      const once = async (createdAt: string) =>
        runBench(
          {
            flags: flags(join(dir, 'ac2'), { workloads: ['sustained', 'prefill-cold-12k'] }),
            command: ['memfit', 'bench'],
          },
          collaborators({
            openEngine: fakeOpener({ decodeRate: 20_000, prefillRate: 1_000_000 }),
            now: stepClock(),
            timestamp: () => createdAt,
            // Free memory and load are inputs of the record; identical runs see identical values.
            freeMemory: () => 8 * 2 ** 30,
            loadAvg1: () => 1.25,
          }),
        );
      const a = await once('2026-12-01T10:00:00.000Z');
      const b = await once('2026-12-02T12:00:00.000Z');
      expect(b.records.map((r) => r.configuration?.id)).toEqual(
        a.records.map((r) => r.configuration?.id),
      );
      expect(b.records[0]?.executionId).not.toBe(a.records[0]?.executionId);
      expect(b.records[0]?.id).not.toBe(a.records[0]?.id);
      for (const [i, record] of b.records.entries()) {
        expect(record.hash).not.toBe(a.records[i]?.hash);
      }
    },
    RUN_TIMEOUT_MS,
  );

  it('AC3: calls the phases in order and records that they did not run', async () => {
    const calls: string[] = [];
    let sampling = false;
    const sampler: Sampler = (pid, options) => {
      calls.push(`sampler start ${pid > 0}`);
      sampling = true;
      return new Promise((resolve) => {
        options.signal?.addEventListener('abort', () => {
          sampling = false;
          calls.push('sampler stop');
          resolve({
            source: 'footprint',
            residency: 'vmtouch',
            hz: 10,
            samples: [
              {
                tMs: 0,
                footprintBytes: 1000,
                modelResidentBytes: 16,
                // Swap as at the start (HOST): no in-run swap delta.
                swapUsedBytes: 512 * 2 ** 20,
                compressedBytes: 0,
                pressure: 'normal',
              },
            ],
            peakCp6Bytes: 1016,
          });
        });
      });
    };
    const run = await runBench(
      {
        flags: flags(join(dir, 'ac3'), {
          workloads: ['sustained'],
          cache: 'cold',
          reps: 1,
          enforcedGb: 12,
          parity: true,
        }),
        command: ['memfit', 'bench'],
      },
      collaborators({
        openEngine: async (path) => {
          const engine = await fakeOpener({ decodeRate: 20_000 }, calls)(path);
          return {
            ...engine,
            async launch(values, signal, onStart) {
              const handle = await engine.launch(values, signal);
              onStart?.(handle.pid);
              calls.push('ready');
              return handle;
            },
          };
        },
        sampler,
        validity: (context) => {
          calls.push(`validity ${context.workload} ${context.flags.enforcedGb}`);
          return Promise.resolve({ status: 'not-run', reason: 'validity: not run' });
        },
        cache: (context) => {
          calls.push(`cache ${context.cacheState}`);
          return notRunCache(context);
        },
        parity: (context) => {
          calls.push(`parity ${context.flags.parity} sampling=${sampling}`);
          return notRunParity(context);
        },
      }),
    );
    expect(calls).toEqual([
      'validity sustained 12',
      'cache cold',
      'launch true',
      'sampler start true',
      'ready',
      'sampler stop',
      'parity true sampling=false',
      'stop',
    ]);
    const record = run.records[0];
    expect(record?.validity).toEqual({
      status: 'INVALID',
      reasons: [
        'validity: not run',
        'cache: not run',
        'parity: not run',
        'enforcement: 12 GB requested, not applied',
      ],
      // Read at an interval, so a slow host takes more than one; evidence.test.ts counts them.
      inRun: { thermalWorst: 'nominal', thermalSamples: expect.any(Number) as number },
      preflight: {
        settleMs: 0,
        acPower: true,
        thermal: 'nominal',
        freeBytes: expect.any(Number) as number,
        swapStartBytes: 512 * 2 ** 20,
        loadAvg1: expect.any(Number) as number,
      },
    });
    expect(record?.validity.inRun?.thermalSamples).toBeGreaterThanOrEqual(1);
    expect(record?.cache).toEqual({ state: 'warm', residencyBeforePct: null, method: 'none' });
    expect(record?.enforcement).toMatchObject({ mode: 'unenforced' });
    expect(record?.parity).toBeUndefined();
    expect(record?.labels).toEqual(['unenforced', 'phase0']);
    expect(record?.memory.startupCovered).toBe(true);
    expect(record?.memory.peakCp6Bytes).toBe(1016);
  });

  it('P0-34 AC1, AC2: the record names no home path, the phases get the absolute ones', async () => {
    const tools = {
      footprint: true,
      vmtouch: join(dir, 'bin', 'vmtouch'),
      llamaServer: join(dir, 'bin', 'llama-server'),
    };
    const engines = [{ recipeId: 'fake', version: '1.0.0', path: join(dir, 'bin', 'fake') }];
    const seen: (string | null)[] = [];
    const out = join(dir, 'p0-34');
    const run = await runBench(
      { flags: flags(out, { workloads: ['sustained'], reps: 1 }), command: ['memfit', model] },
      collaborators({
        openEngine: fakeOpener({ decodeRate: 100_000, prefillRate: 1_000_000 }),
        probeHost: () => Promise.resolve({ ...HOST, tools, engines }),
        cache: (context) => {
          seen.push(context.host.tools.vmtouch);
          return Promise.resolve({ status: 'not-run', reason: `cache: ${tools.vmtouch} failed` });
        },
        parity: notRunParity,
      }),
    );
    expect(seen).toEqual([tools.vmtouch]);
    const text = await readFile(run.paths[0] ?? '', 'utf8');
    expect(text).not.toContain(dir);
    const record = benchRecordSchema.parse(JSON.parse(text));
    expect(record.host.tools.vmtouch).toBe('~/bin/vmtouch');
    expect(record.host.tools.llamaServer).toBe('~/bin/llama-server');
    expect(record.host.engines[0]?.path).toBe('~/bin/fake');
    expect(record.validity.reasons).toContain('cache: ~/bin/vmtouch failed');
  });

  it('P0-35 AC3: a run on a model directory records its name, total size and digest', async () => {
    const models = join(dir, 'p0-35-models', 'tiny-Q4_K_M');
    await mkdir(join(models, 'weights'), { recursive: true });
    await writeFile(join(models, 'config.json'), '{}');
    await writeFile(join(models, 'weights', 'a.bin'), 'abc');
    const run = await runBench(
      {
        flags: flags(join(dir, 'p0-35'), { model: models, workloads: ['sustained'], reps: 1 }),
        command: ['memfit', 'bench', '--model', models],
      },
      collaborators({
        openEngine: fakeOpener({ decodeRate: 100_000, prefillRate: 1_000_000 }),
        cache: notRunCache,
        parity: notRunParity,
      }),
    );
    const record = benchRecordSchema.parse(JSON.parse(await readFile(run.paths[0] ?? '', 'utf8')));
    expect(record.model).toEqual(await describeModel(models));
    expect(record.model).toMatchObject({ file: 'tiny-Q4_K_M', sizeBytes: 5, quant: 'unknown' });
  });

  it('skips workloads that do not fit the context and stops the engine on failure', async () => {
    const calls: string[] = [];
    const run = await runBench(
      { flags: flags(join(dir, 'skip'), { ctx: 4096, workloads: ['decode-8k'] }), command: ['m'] },
      collaborators({ openEngine: fakeOpener({}, calls) }),
    );
    expect(run).toEqual({ records: [], paths: [], failures: [], skipped: ['decode-8k'] });
    expect(calls).toEqual([]);

    await expect(
      runBench(
        // FakeEngine's own context is smaller than the prompt, so the request fails with 400.
        {
          flags: flags(join(dir, 'fail'), { ctx: 2048, workloads: ['sustained'] }),
          command: ['m'],
        },
        collaborators({
          openEngine: (path) =>
            fakeOpener(
              {},
              calls,
            )(path).then((session) => ({
              ...session,
              launch: (values) => session.launch({ ...values, ctx: 32 }),
            })),
        }),
      ),
    ).rejects.toThrow(/HTTP 400/);
    expect(calls).toEqual(['launch true', 'stop']);
  });
});

it('refreshes the host and times each launch and request interval independently', async () => {
  let probes = 0;
  let ticks = 0;
  const boundaries: number[] = [];
  const run = await runBench(
    {
      flags: flags(join(dir, 'timed'), { workloads: ['sustained', 'prefill-cold-12k'], reps: 1 }),
      command: ['memfit', 'bench'],
    },
    collaborators({
      openEngine: fakeOpener({ decodeRate: 20_000, prefillRate: 1_000_000 }),
      probeHost: async () => ({ ...HOST, swapUsedBytes: probes++ * 1024 }),
      now: () => ++ticks,
      sampler: (pid, options) => {
        boundaries.push(ticks);
        return fakeSampler(pid, options).finally(() => {
          boundaries.push(ticks);
        });
      },
    }),
  );
  expect(probes).toBe(2);
  expect(run.records.map((r) => r.validity.preflight.swapStartBytes)).toEqual([0, 1024]);
  for (const [i, r] of run.records.entries()) {
    // The first pair is the sizing pass, which samples too.
    const start = boundaries[2 * i + 2] ?? 0;
    const end = boundaries[2 * i + 3] ?? 0;
    expect(r.timing).toMatchObject({ engineStartMs: 1, workloadMs: end - start - 1 });
    expect(r.timing.workloadMs).toBeGreaterThan(0);
  }
});

it.each(['cold', 'warm'] as const)(
  'isolates cold trials and reuses warm processes (%s)',
  async (cache) => {
    const events: string[] = [];
    const result = await runBench(
      {
        flags: flags(join(dir, 'cycles', cache), { workloads: ['prefill-cold-12k'], cache }),
        command: ['m'],
      },
      collaborators({
        probeHost: async () => ({ ...HOST, tools: { ...HOST.tools, vmtouch: '/fake/vmtouch' } }),
        openEngine: fakeOpener({ prefillRate: 1_000_000 }, events),
        cache: createCachePhase({
          run: async (_, args) => {
            events.push(args.includes('-e') ? 'evict' : 'verify');
            return { status: 'ok', stdout: 'Resident Pages: 0/100', detail: '' };
          },
        }),
      }),
    );
    // The first launch and stop are the sizing pass.
    expect(events).toEqual([
      'launch true',
      'stop',
      ...(cache === 'cold'
        ? Array(3).fill(['evict', 'verify', 'launch true', 'stop']).flat()
        : ['verify', 'launch true', 'stop']),
    ]);
    const record = result.records[0];
    expect(record?.results.perRep).toHaveLength(3);
    expect(record?.cache.state).toBe(cache);
    if (cache === 'cold') {
      expect(record?.timing.coldTrials).toHaveLength(3);
      for (const trial of record?.timing.coldTrials ?? []) {
        expect(trial.ttftMs).toBeGreaterThan(0);
        expect(trial.loadMs).toBeNull();
        expect(trial.prefillMs).toBeNull();
      }
    } else expect(record?.timing.coldTrials).toBeUndefined();
  },
);

it.each([
  ['lowest rate and longest gap', { residentHz: 2.5, residentMaxGapMs: 417 }],
  ['no value when one launch has none', {}],
])('P0-36 AC3: combines the residency rate of cold launches (%s)', async (name, second) => {
  const good = { residentHz: 10, residentMaxGapMs: 100 };
  // The first launch is the sizing pass; its series is used only when the engine ends there.
  const rates = [{ residentHz: 1 }, good, second, good];
  let launch = 0;
  const result = await runBench(
    {
      flags: flags(join(dir, 'residency', name.slice(0, 2)), { workloads: ['prefill-cold-12k'] }),
      command: ['m'],
    },
    collaborators({
      openEngine: fakeOpener({ prefillRate: 1_000_000 }),
      sampler: async (pid, options) => ({
        ...(await fakeSampler(pid, options)),
        quality: {
          requestedHz: 10,
          maxGapMs: 100,
          missingSamples: 0,
          polls: 2,
          residentPolls: 2,
          ballastVerified: null,
          ...rates[launch++],
        },
      }),
    }),
  );
  expect(launch).toBe(4);
  const quality = result.records[0]?.memory.quality;
  expect(quality?.polls).toBe(6);
  expect({
    residentHz: quality?.residentHz,
    residentMaxGapMs: quality?.residentMaxGapMs,
  }).toEqual({ residentHz: undefined, residentMaxGapMs: undefined, ...second });
});

it('stops and releases the failing second cold trial before abandoning the batch', async () => {
  const events: string[] = [];
  let trial = 0;
  await expect(
    runBench(
      {
        flags: flags(join(dir, 'abort-cold'), { workloads: ['prefill-cold-12k'] }),
        command: ['m'],
      },
      collaborators({
        cache: async () => ({
          status: 'done',
          report: {
            cache: { state: 'cold', method: 'vmtouch-e', residencyBeforePct: 0 },
            enforcement: { mode: 'unenforced', freeBytes: 0 },
            release: async () => {
              events.push('release');
            },
          },
        }),
        openEngine: async (path) => {
          const engine = await fakeOpener({ prefillRate: 1_000_000 }, events)(path);
          return {
            ...engine,
            // Launch 1 is the sizing pass, launch 3 the second cold trial.
            launch: (values) => engine.launch({ ...values, ctx: ++trial === 3 ? 32 : values.ctx }),
          };
        },
      }),
    ),
  ).rejects.toThrow(/HTTP 400/);
  expect(events).toEqual([
    'launch true',
    'stop',
    'launch true',
    'stop',
    'release',
    'launch true',
    'stop',
    'release',
  ]);
});

it('drains sampling when readiness fails after spawn', async () => {
  const events: string[] = [];
  await expect(
    runBench(
      { flags: flags(join(dir, 'not-ready'), { workloads: ['sustained'] }), command: ['m'] },
      collaborators({
        sampler: (pid, options) => {
          events.push('sampling ' + String(pid));
          return fakeSampler(pid, options).then((series) => {
            events.push('drained');
            return series;
          });
        },
        openEngine: async (path) => ({
          ...(await fakeOpener({})(path)),
          async launch(_, __, onStart) {
            onStart?.(123);
            throw new Error('not ready');
          },
        }),
      }),
    ),
  ).rejects.toThrow('not ready');
  expect(events).toEqual(['sampling 123', 'drained']);
});

describe('P0-31: orphaned ballast', () => {
  const FIXTURE = fileURLToPath(
    new URL('../phases/cache/fixtures/orphan-ballast.ts', import.meta.url),
  );

  function alive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  async function exists(path: string): Promise<boolean> {
    return readFile(path).then(
      () => true,
      () => false,
    );
  }

  it(
    "AC3: the next run ends a crashed bench's stand-in ballast and removes its file",
    async () => {
      const home = await mkdtemp(join(tmpdir(), 'memfit-orphan-'));
      const runDir = join(home, 'run');
      const child = spawn(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', FIXTURE, runDir],
        {
          stdio: ['ignore', 'pipe', 'inherit'],
        },
      );
      let standIn: number | undefined;
      try {
        const placed = await new Promise<{ pid: number; filler: string }>((resolve, reject) => {
          let stdout = '';
          child.once('error', reject);
          child.once('exit', () => reject(new Error('the fixture exited early')));
          child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
            stdout += chunk;
            const line = stdout.split('\n')[0];
            if (stdout.includes('\n') && line !== undefined) resolve(JSON.parse(line));
          });
        });
        standIn = placed.pid;
        const killed = new Promise((resolve) => child.once('exit', resolve));
        child.kill('SIGKILL');
        await killed;
        expect(alive(placed.pid)).toBe(true);
        expect(await exists(placed.filler)).toBe(true);

        const warnings: string[] = [];
        const run = await runBench(
          { flags: flags(join(home, 'out'), { workloads: ['sustained'] }), command: ['m'] },
          collaborators({
            openEngine: fakeOpener({ decodeRate: 20_000, prefillRate: 1_000_000 }),
            lockPath: join(home, 'bench.lock'),
            warn: (message) => warnings.push(message),
          }),
        );
        expect(run.records).toHaveLength(1);
        expect(await exists(placed.filler)).toBe(false);
        expect(alive(placed.pid)).toBe(false);
        expect(warnings).toContainEqual(
          expect.stringMatching(
            new RegExp(`^removed 1 orphaned ballast file .*ended its process PID ${placed.pid}$`),
          ),
        );
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        if (standIn !== undefined && alive(standIn)) process.kill(standIn, 'SIGKILL');
        await rm(home, { recursive: true, force: true });
      }
    },
    RUN_TIMEOUT_MS,
  );

  it(
    "AC4: sweeps once before the first pre-flight and never touches the run's own ballast",
    async () => {
      const home = await mkdtemp(join(tmpdir(), 'memfit-own-'));
      const runDir = join(home, 'run');
      const orphan = join(runDir, 'ballast-999999-1.gguf');
      const own = join(runDir, `ballast-${process.pid}-1.gguf`);
      await mkdir(runDir, { recursive: true });
      await writeFile(orphan, 'orphan');
      const events: string[] = [];
      try {
        const run = await runBench(
          {
            flags: flags(join(home, 'out'), { workloads: ['sustained', 'decode-8k'] }),
            command: ['m'],
          },
          collaborators({
            openEngine: fakeOpener({ decodeRate: 20_000, prefillRate: 1_000_000 }),
            lockPath: join(home, 'bench.lock'),
            sweepBallast: async (dir, warn) => {
              events.push(`sweep ${dir === runDir}`);
              return sweepOrphanedBallast(dir, {
                ...realSweepTools({ warn }),
                listProcesses: async () => [],
                kill: () => {
                  throw new Error('unexpected signal');
                },
              });
            },
            validity: async () => {
              events.push('pre-flight');
              return { status: 'not-run', reason: 'validity: not run' };
            },
            cache: async (context) => {
              events.push(`cache ${context.workload} orphan ${await exists(orphan)}`);
              // The run's own ballast is placed now, after the sweep, and kept until the run ends.
              if (!(await exists(own))) await writeFile(own, 'own');
              return { status: 'not-run', reason: 'cache: not run' };
            },
          }),
        );
        expect(run.records).toHaveLength(2);
        expect(events).toEqual([
          'sweep true',
          'pre-flight',
          'cache sustained orphan false',
          'pre-flight',
          'cache decode-8k orphan false',
        ]);
        expect(await exists(own)).toBe(true);
        expect(await readdir(runDir)).toEqual([`ballast-${process.pid}-1.gguf`]);
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    },
    RUN_TIMEOUT_MS,
  );
});
