import { spawn } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BallastSweepError,
  LeftoverEngineError,
  createCachePhase,
  defaultCollaborators,
  fakeSampler,
  runSummarySchema,
  type BallastTools,
  type BenchCollaborators,
  type RecheckResult,
} from '@memfit/bench';
import { benchFailureSchema, benchRecordSchema, type HostReport } from '@memfit/contracts';
import { FAKE_ENGINE_BIN, FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { EXIT, type CliIo } from '../command.ts';
import {
  measurementExit,
  BENCH_DEFAULTS,
  benchCommand,
  createBenchCommand,
  parseBenchArgs,
  recheckExit,
  resolveModel,
} from './bench.ts';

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
  tools: { footprint: true, vmtouch: null, llamaServer: null },
};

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

function capture(): CliIo & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    stdout: (text: string) => void (io.out += text),
    stderr: (text: string) => void (io.err += text),
  };
  return io;
}

/**
 * Real recipe engine and FakeEngine; the host probe and sampler stay fakes (no live host
 * state) and bench.lock lives in the temp dir, never in the real `~/.memfit`.
 */
const command = createBenchCommand((): BenchCollaborators => ({
  ...defaultCollaborators(),
  probeHost: () => Promise.resolve(HOST),
  sampler: fakeSampler,
  lockPath: join(dir, 'bench.lock'),
}));

let dir: string;
let recipe: string;
let model: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-cli-bench-'));
  // The fixture names bin.mjs relative to the repository root; point it at the absolute path.
  const fixture = await readFile(FAKE_ENGINE_RECIPE, 'utf8');
  recipe = join(dir, 'fake-engine.json');
  await writeFile(recipe, fixture.replaceAll('packages/engine-fake/bin.mjs', FAKE_ENGINE_BIN));
  model = join(dir, 'dummy-Q4_K_M.gguf');
  await writeFile(model, 'not a real model\n');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('parseBenchArgs', () => {
  it('applies the defaults', () => {
    expect(parseBenchArgs(['--recipe', 'r.json', '--model', 'm.gguf'])).toEqual({
      recipe: 'r.json',
      model: 'm.gguf',
      ctx: BENCH_DEFAULTS.ctx,
      reps: BENCH_DEFAULTS.reps,
      parity: false,
      out: BENCH_DEFAULTS.out,
    });
  });

  it('parses every flag', () => {
    expect(
      parseBenchArgs([
        '--recipe=r.json',
        '--model',
        'm.gguf',
        '--ctx',
        '16384',
        '--reps',
        '5',
        '--cache',
        'uncached',
        '--enforced',
        '10.5',
        '--require-enforced',
        '--parity',
        '--out',
        'o',
        '--wait',
        '--quiet',
      ]),
    ).toEqual({
      recipe: 'r.json',
      model: 'm.gguf',
      ctx: 16384,
      reps: 5,
      cache: 'uncached',
      enforcedGb: 10.5,
      requireEnforced: true,
      parity: true,
      out: 'o',
      wait: true,
      quiet: true,
    });
  });

  it.each([
    [[], '--recipe is required'],
    [['--recipe', 'r'], '--model is required'],
    [['--recipe', 'r', '--model', 'm', '--reps', '0'], '--reps must be a positive integer'],
    [['--recipe', 'r', '--model', 'm', '--reps', '2.5'], '--reps must be a positive integer'],
    [['--recipe', 'r', '--model', 'm', '--ctx', 'big'], '--ctx must be a positive integer'],
    [['--recipe', 'r', '--model', 'm', '--ctx', '1000'], 'too small for every workload'],
    [['--recipe', 'r', '--model', 'm', '--cache', 'hot'], '--cache must be one of'],
    [['--recipe', 'r', '--model', 'm', '--enforced', '0'], '--enforced must be a positive'],
    [['--recipe', 'r', '--model', 'm', '--enforced', '-1'], ''],
    [['--recipe', 'r', '--model', 'm', '--require-enforced'], 'requires --enforced'],
    [['--recipe', 'r', '--model', 'm', '--when-valid', '0'], '--when-valid must be a positive'],
    [['--recipe', 'r', '--model', 'm', '--when-valid', 'soon'], 'soon'],
    [['--recipe', 'r', '--model', 'm', '--when-valid', '--dry-run'], 'choose --when-valid or'],
    [['--recipe', 'r', '--model', 'm', '--nope'], "Unknown option '--nope'"],
    [['--recipe', 'r', '--model', 'm', 'extra'], 'extra'],
    [['--recipe', '', '--model', 'm'], '--recipe must not be empty'],
  ])('rejects %j with exit 2', async (args, message) => {
    const io = capture();
    expect(await command.run(args, io)).toBe(EXIT.usage);
    expect(io.err).toContain(message);
    expect(io.err).toContain('Usage: memfit bench');
    expect(io.out).toBe('');
  });
});

describe('memfit bench', () => {
  it('is no longer a stub and prints its help', async () => {
    expect(benchCommand.stub).toBeUndefined();
    const io = capture();
    expect(await benchCommand.run(['--help'], io)).toBe(EXIT.ok);
    expect(io.out).toContain('--enforced <GB>');
  });

  it('exits 1 on a runtime error (missing model file)', async () => {
    const io = capture();
    const args = ['--recipe', recipe, '--model', join(dir, 'missing.gguf'), '--out', dir];
    expect(await command.run(args, io)).toBe(EXIT.failure);
    expect(io.err).toContain('memfit bench:');
  });

  it('exits 1 on an invalid recipe', async () => {
    const bad = join(dir, 'bad.json');
    await writeFile(bad, '{"schema":"memfit.recipe/0","id":"bad"}');
    const io = capture();
    expect(await command.run(['--recipe', bad, '--model', model], io)).toBe(EXIT.failure);
    expect(io.err).toContain('bad.json');
  });

  // Timing assertion: a loaded host (other builds, other sessions) can delay a single run, so
  // it gets two retries; a real rate bug still fails all three attempts.
  let ac1Attempt = 0;
  it(
    'AC1: --reps 3 on the FakeEngine recipe writes valid records within 5 % of its rates',
    { retry: 2, timeout: within(60_000) },
    async () => {
      ac1Attempt += 1;
      const out = join(dir, `out-${ac1Attempt}`);
      const io = capture();
      const args = ['--recipe', recipe, '--model', model, '--reps', '3', '--out', out, '--quiet'];
      expect(await command.run(args, io)).toBe(EXIT.invalid);
      expect(io.err).toBe('');

      // The fixture recipe runs FakeEngine at 1000 tok/s decode and 50 000 tok/s prefill.
      const expected: Record<string, number> = {
        'decode-8k': 1000,
        'decode-32k': 1000,
        'prefill-cold-12k': 50_000,
        // The sizing pass lands just below the 16 319-token target (P0-32).
        'ttft-warm-16k': (16_319 / 50_000) * 1000,
        sustained: 1000,
      };
      const files = await readdir(out);
      expect(files).toHaveLength(5);
      const names: string[] = [];
      for (const file of files) {
        const record = benchRecordSchema.parse(
          JSON.parse(await readFile(join(out, file), 'utf8')) as unknown,
        );
        names.push(record.workload.name);
        expect(file).toBe(`${record.id}.json`);
        expect(record.engine.recipeId).toBe('fake-engine');
        expect(record.engine.version).toBe('0.0.0');
        expect(record.engine.argv).toContain('${port}');
        expect(record.command.slice(0, 2)).toEqual(['memfit', 'bench']);
        expect(record.workload.repetitions).toBe(3);
        expect(record.labels).toContain('phase0');
        expect(record.validity['status']).toBe('INVALID');
        const target = expected[record.workload.name] as number;
        expect(
          offTarget(record.results.median, target),
          `${record.workload.name} median ${record.results.median} against ${target}`,
        ).toBe(false);
      }
      expect(names.sort()).toEqual(Object.keys(expected).sort());
      expect(io.out.match(/^\S.*$/gm)).toHaveLength(5);
      expect(io.out).toContain('\n  - in-run: no memory samples, swap and pressure unverified\n');
    },
  );

  it('exits 2 naming the holder PID while another bench holds bench.lock', async () => {
    const lockPath = join(dir, 'bench.lock');
    // The parent of this test process is alive for the whole test.
    await writeFile(lockPath, JSON.stringify({ pid: process.ppid, startedAt: 'earlier' }));
    try {
      const io = capture();
      const args = ['--recipe', recipe, '--model', model, '--out', join(dir, 'busy')];
      expect(await command.run(args, io)).toBe(EXIT.usage);
      expect(io.err).toContain(`PID ${process.ppid}`);
      expect(io.err).toContain('--wait');
      expect(io.out).toBe('');
    } finally {
      await rm(lockPath, { force: true });
    }
  });

  it('P0-31: exits 2 naming the PID when an orphaned ballast cannot be ended', async () => {
    const filler = join(dir, 'run', 'ballast-4321-1.gguf');
    const refusing = createBenchCommand((): BenchCollaborators => ({
      ...defaultCollaborators(),
      probeHost: () => Promise.resolve(HOST),
      sampler: fakeSampler,
      lockPath: join(dir, 'bench.lock'),
      sweepBallast: () => Promise.reject(new BallastSweepError([4321], [filler])),
    }));
    const io = capture();
    const args = ['--recipe', recipe, '--model', model, '--out', join(dir, 'refused')];
    expect(await refusing.run(args, io)).toBe(EXIT.usage);
    expect(io.err).toContain('PID 4321');
    expect(io.err).toContain(filler);
    expect(io.out).toBe('');
    // The refusal comes before any engine launch: nothing was written.
    await expect(readdir(join(dir, 'refused'))).rejects.toThrow();
  });

  it('P0-60: exits 2 naming the PID when a leftover engine cannot be ended', async () => {
    const note = join(dir, 'run', 'engine-4321.json');
    const refusing = createBenchCommand((): BenchCollaborators => ({
      ...defaultCollaborators(),
      probeHost: () => Promise.resolve(HOST),
      sampler: fakeSampler,
      lockPath: join(dir, 'bench.lock'),
      sweepEngines: () => Promise.reject(new LeftoverEngineError([4321], [note])),
    }));
    const io = capture();
    const args = ['--recipe', recipe, '--model', model, '--out', join(dir, 'leftover')];
    expect(await refusing.run(args, io)).toBe(EXIT.usage);
    expect(io.err).toContain('PID 4321');
    expect(io.err).toContain(note);
    await expect(readdir(join(dir, 'leftover'))).rejects.toThrow();
  });
});

/** Starts `memfit bench` in its own Node process with HOME redirected to a temp dir. */
function benchProcess(
  home: string,
  args: readonly string[],
  mode = 'invalid',
): { pid: number; done: Promise<{ code: number | null; stdout: string; stderr: string }> } {
  // The driver runs the real command with the fake host probe and sampler; bench.lock comes
  // from the default collaborators, i.e. `$HOME/.memfit/bench.lock`.
  const driver = [
    "import { defaultCollaborators, fakeSampler } from '@memfit/bench';",
    "import { createBenchCommand } from './src/commands/bench.ts';",
    'let index=0; const { host, args,mode } = JSON.parse(process.env.MEMFIT_TEST_BENCH);',
    'const command = createBenchCommand(() => ({',
    '  ...defaultCollaborators(),',
    '  probeHost: () => Promise.resolve(host),',
    '  loadAvg1:()=>0, freeMemory:()=>12*2**30, probeThermal:async()=>"nominal",',
    '  sampler: mode==="invalid"?fakeSampler:async (pid,options)=>{',
    '    const series=await fakeSampler(pid,options);',
    // Call 0 is the sizing pass, call 1 the first workload.
    '    if(mode==="mixed" && index++>1) return series;',
    '    return {...series,samples:[{tMs:0,footprintBytes:1,modelResidentBytes:null,swapUsedBytes:0,compressedBytes:0,pressure:"normal"}],peakCp6Bytes:1};',
    '  },',
    // A second FakeEngine stands for the ballast; Ctrl-C comes once the first one is ready.
    '  ...(mode==="interrupt"?{',
    '    cache: async (context)=>{',
    '      const session=await defaultCollaborators().openEngine(context.flags.recipe);',
    '      const ballast=await session.launch({model:context.modelPath,ctx:2048});',
    '      return {status:"done",report:{cache:{state:"warm",residencyBeforePct:null,method:"none"},',
    '        enforcement:{mode:"unenforced",freeBytes:1},release:async()=>{',
    '          await ballast.stop(); process.stderr.write(`ballast ${ballast.pid} released\\n`);}}};',
    '    },',
    '    sampler:(pid,options)=>{process.stderr.write(`engine ${pid} started\\n`);return fakeSampler(pid,options);},',
    '    servedModel:async()=>{setTimeout(()=>process.kill(process.pid,"SIGINT"),50);return null;},',
    '  }:{}),',
    '}));',
    'const io = { stdout: (t) => process.stdout.write(t), stderr: (t) => process.stderr.write(t) };',
    'process.exitCode = await command.run(args, io);',
  ].join('\n');
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', driver],
    {
      cwd: fileURLToPath(new URL('../..', import.meta.url)),
      env: {
        ...process.env,
        HOME: home,
        MEMFIT_TEST_BENCH: JSON.stringify({ host: HOST, args, mode }),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (text: string) => (stdout += text));
  child.stderr.setEncoding('utf8').on('data', (text: string) => (stderr += text));
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>(
    (resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    },
  );
  return { pid: child.pid ?? 0, done };
}

describe('memfit bench: bench.lock across processes (ADR 0002 §6)', () => {
  let home = '';
  let slowRecipe = '';
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-lock-'));
    // FakeEngine takes 2 s to load, so the first bench holds the lock while the second starts.
    const fixture = JSON.parse(await readFile(recipe, 'utf8')) as {
      launch: { argv: string[] };
    };
    fixture.launch.argv = [
      ...fixture.launch.argv.map((arg) => (arg === '1000' ? '20000' : arg)),
      '--load-ms',
      '2000',
    ];
    await mkdir(join(home, 'recipes'));
    slowRecipe = join(home, 'recipes', 'fake-engine.json');
    await writeFile(slowRecipe, JSON.stringify(fixture));
  });
  afterAll(async () => {
    await rm(home, { recursive: true, force: true });
  });

  const args = (out: string, extra: readonly string[] = []) => [
    '--recipe',
    slowRecipe,
    '--model',
    model,
    '--ctx',
    '2048',
    '--reps',
    '1',
    '--out',
    join(home, out),
    ...extra,
  ];

  it(
    'AC1: of two concurrent benches exactly one runs and the other exits 2',
    async () => {
      const runs = [benchProcess(home, args('a')), benchProcess(home, args('b'))];
      const results = await Promise.all(runs.map((run) => run.done));
      const codes = results.map((result) => result.code);
      expect([...codes].sort(), JSON.stringify(results)).toEqual([EXIT.usage, EXIT.invalid]);
      const winner = codes.indexOf(EXIT.invalid);
      const loser = 1 - winner;
      expect(results[loser]?.stderr).toContain(`PID ${runs[winner]?.pid}`);
      expect(results[loser]?.stdout).toBe('');
      expect(results[winner]?.stdout).toContain('sustained');
      expect(await readdir(join(home, winner === 0 ? 'a' : 'b'))).toHaveLength(1);
      await expect(readdir(join(home, loser === 0 ? 'a' : 'b'))).rejects.toThrow(/ENOENT/);
      // The winner released the lock on its way out, and no note of its engine is left.
      expect(await readdir(join(home, '.memfit'), { recursive: true })).toEqual(['run']);
    },
    within(60_000),
  );

  it(
    'AC1: with --wait the second bench waits and runs after the first',
    async () => {
      await mkdir(join(home, '.memfit'), { recursive: true });
      const runs = [
        benchProcess(home, args('wait-a', ['--wait'])),
        benchProcess(home, args('wait-b', ['--wait'])),
      ];
      const results = await Promise.all(runs.map((run) => run.done));
      expect(
        results.map((result) => result.code),
        JSON.stringify(results),
      ).toEqual([EXIT.invalid, EXIT.invalid]);
      const waited = results.findIndex((result) => result.stderr.includes('waiting for'));
      expect(waited, JSON.stringify(results)).toBeGreaterThanOrEqual(0);
      // The waiter names the holder's PID, or only the lock path when it read the lock file in the
      // instant between its creation and the write of the holder line (a legitimate product answer).
      const waitLine = results[waited]?.stderr
        .split('\n')
        .find((line) => line.includes('waiting for'));
      if (waitLine?.includes('held by') === true) {
        expect(waitLine).toContain(`PID ${runs[1 - waited]?.pid}`);
      } else {
        expect(waitLine).toContain(join(home, '.memfit'));
      }
      expect(await readdir(join(home, 'wait-a'))).toHaveLength(1);
      expect(await readdir(join(home, 'wait-b'))).toHaveLength(1);
      expect(await readdir(join(home, '.memfit'), { recursive: true })).toEqual(['run']);
    },
    within(60_000),
  );
});

it(
  'returns strict shell statuses and retains diagnostic rows',
  async () => {
    const home = join(dir, 'status');
    const args = [
      '--recipe',
      recipe,
      '--model',
      model,
      '--reps',
      '1',
      '--workload',
      'decode-8k',
      '--workload',
      'ttft-warm-16k',
    ];
    for (const [mode, code] of [
      ['valid', 0],
      ['mixed', 3],
      ['invalid', 4],
    ] as const) {
      const out = join(home, mode);
      const result = await benchProcess(home, [...args, '--out', out], mode).done;
      expect(result.code, JSON.stringify(result)).toBe(code);
      expect(await readdir(out)).toHaveLength(2);
      expect(result.stdout.match(/INVALID/g)?.length ?? 0).toBe(
        mode === 'valid' ? 0 : mode === 'mixed' ? 1 : 2,
      );
    }
    expect((await benchProcess(home, []).done).code).toBe(2);
    expect(
      (await benchProcess(home, ['--recipe', recipe, '--model', join(home, 'missing')]).done).code,
    ).toBe(1);
  },
  within(120_000),
);

it(
  'P0-32 AC3: without prompt usage the run has no valid measurement and exits 4',
  async () => {
    const home = join(dir, 'no-usage');
    const hidden = join(dir, 'fake-engine-no-usage.json');
    const fixture = JSON.parse(await readFile(recipe, 'utf8')) as {
      id: string;
      launch: { argv: string[] };
    };
    // A recipe's id is its file name.
    fixture.id = 'fake-engine-no-usage';
    fixture.launch.argv.push('--usage', 'no-prompt');
    await writeFile(hidden, JSON.stringify(fixture));
    const out = join(home, 'out');
    const args = ['--recipe', hidden, '--model', model, '--reps', '1', '--workload', 'decode-8k'];
    const result = await benchProcess(home, [...args, '--ctx', '8192', '--out', out], 'valid').done;
    expect(result.code, JSON.stringify(result)).toBe(EXIT.invalid);
    const [file] = await readdir(out);
    const record = benchRecordSchema.parse(JSON.parse(await readFile(join(out, file!), 'utf8')));
    expect(record.validity.status).toBe('INVALID');
    expect(record.validity.reasons).toContain('prompt size unverified');
  },
  within(60_000),
);

it('includes resumed rows and gives matrix execution errors priority', () => {
  expect(measurementExit(['resumed', 'valid'])).toBe(0);
  expect(measurementExit(['resumed', 'INVALID'])).toBe(3);
  expect(measurementExit(['mixed'])).toBe(3);
  expect(measurementExit(['valid', 'error', 'INVALID'])).toBe(1);
  expect(measurementExit(['valid', 'crashed'])).toBe(1);
  expect(measurementExit([])).toBe(4);
});

it('fixes the profile sample size before launch', () => {
  const flags = ['--recipe', 'x', '--model', 'y', '--profile'];
  for (const [name, n] of [
    ['quick', 3],
    ['standard', 9],
    ['scientific', 100],
  ] as const)
    expect(parseBenchArgs([...flags, name]).reps).toBe(n);
  expect(() => parseBenchArgs([...flags, 'scientific', '--reps', '5'])).toThrow(/profile/);
  expect(() => parseBenchArgs([...flags, 'constructor'])).toThrow(/profile/);
});

describe('memfit bench: recipe version range (P0-30)', () => {
  const RANGE = '>=1.0.0 <1.1.0';
  let home = '';
  let outside = '';
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-versions-'));
    // FakeEngine reports 0.0.0, which lies below the range.
    const fixture = JSON.parse(await readFile(recipe, 'utf8')) as Record<string, unknown>;
    outside = join(home, 'fake-engine.json');
    await writeFile(outside, JSON.stringify({ ...fixture, versions: RANGE }));
  });
  afterAll(async () => {
    await rm(home, { recursive: true, force: true });
  });
  const args = (path: string, out: string) => [
    '--recipe',
    path,
    '--model',
    model,
    '--reps',
    '1',
    '--workload',
    'decode-8k',
    '--out',
    out,
  ];

  it(
    'AC3: an out-of-range engine writes an INVALID record with the reason and exits 4',
    async () => {
      // The same run with the in-range fixture recipe is valid (exit 0, see the status test).
      const out = join(home, 'outside');
      const result = await benchProcess(home, args(outside, out), 'valid').done;
      expect(result.code, JSON.stringify(result)).toBe(EXIT.invalid);
      const files = await readdir(out);
      expect(files).toHaveLength(1);
      const record = benchRecordSchema.parse(
        JSON.parse(await readFile(join(out, files[0]!), 'utf8')) as unknown,
      );
      expect(record.engine).toMatchObject({ version: '0.0.0', versionCheck: 'out-of-range' });
      expect(record.validity.status).toBe('INVALID');
      expect(record.validity.reasons).toEqual([
        'engine version 0.0.0 is outside the recipe range >=1.0.0 <1.1.0',
      ]);
    },
    within(60_000),
  );

  it(
    'AC4: --dry-run for the same setup exits 2 and names the range',
    async () => {
      const io = capture();
      const code = await command.run(['--dry-run', ...args(outside, join(home, 'dry'))], io);
      expect(code).toBe(EXIT.usage);
      expect(io.out).toContain(`- engine version 0.0.0 is outside the recipe range ${RANGE}`);
      expect(io.out).toContain(`Recipe versions: ${RANGE} (out-of-range)`);
      await expect(readdir(join(home, 'dry'))).rejects.toThrow();
    },
    within(30_000),
  );
});

describe('memfit bench: an engine that ends (P0-58)', () => {
  // The file name has to match the recipe id, so every variant gets its own directory.
  async function dyingRecipe(name: string, extra: string[]): Promise<string> {
    const fixture = JSON.parse(await readFile(recipe, 'utf8')) as { launch: { argv: string[] } };
    fixture.launch.argv.push(...extra);
    await mkdir(join(dir, name), { recursive: true });
    const path = join(dir, name, 'fake-engine.json');
    await writeFile(path, JSON.stringify(fixture));
    return path;
  }

  it.each([
    ['launch', ['--die-launch-ms', '20'], 'launch'],
    ['tokens', ['--die-after-tokens', '20', '--die-with', 'SIGKILL'], 'measure'],
  ])(
    'AC4: exits 4 and prints the failure document (%s)',
    async (name, extra, phase) => {
      const path = await dyingRecipe(name, extra);
      const out = await mkdtemp(join(dir, `died-${name}-`));
      const io = capture();
      const args = ['--recipe', path, '--model', model, '--reps', '1', '--out', out];
      const code = await command.run([...args, '--workload', 'sustained'], io);
      expect(code, io.err).toBe(EXIT.invalid);
      expect(await readdir(out)).toEqual(['failures']);
      const [file] = await readdir(join(out, 'failures'));
      const document = benchFailureSchema.parse(
        JSON.parse(await readFile(join(out, 'failures', file!), 'utf8')) as unknown,
      );
      expect(document.phase).toBe(phase);
      expect(io.out).toContain(`sustained  no result  engine ended in ${phase}: `);
      expect(io.out).toContain(join(out, 'failures', file!));
      await expect(readFile(join(dir, 'bench.lock'))).rejects.toThrow();
    },
    within(60_000),
  );
});

/** The real command on a quiet fake host whose sampler gives one good sample: rows are valid. */
const quietCommand = (overrides: Partial<BenchCollaborators> = {}) =>
  createBenchCommand((): BenchCollaborators => ({
    ...defaultCollaborators(),
    probeHost: () => Promise.resolve(HOST),
    probeThermal: () => Promise.resolve('nominal'),
    loadAvg1: () => 0,
    freeMemory: () => 12 * 2 ** 30,
    lockPath: join(dir, 'bench.lock'),
    sampler: async (pid, options) => ({
      ...(await fakeSampler(pid, options)),
      samples: [
        {
          tMs: 0,
          footprintBytes: 1,
          modelResidentBytes: null,
          swapUsedBytes: 0,
          compressedBytes: 0,
          pressure: 'normal',
        },
      ],
      peakCp6Bytes: 1,
    }),
    ...overrides,
  }));

it(
  'P0-50: an enforced run whose cap is not applied is INVALID and exits 4',
  async () => {
    // vm_stat fails, so the real cache phase refuses the cap before it writes or starts anything.
    const run = () =>
      Promise.resolve({ status: 'missing', stdout: '', detail: 'refused' } as const);
    const tools = { run, vmStatPath: 'vm_stat', sysctlPath: 'sysctl', warn: () => undefined };
    const unenforced = quietCommand({
      cache: createCachePhase({ run, ballast: () => tools as unknown as BallastTools }),
    });
    const out = join(dir, 'cap-not-applied');
    const args = ['--recipe', recipe, '--model', model, '--reps', '1', '--workload', 'sustained'];
    const io = capture();
    const code = await unenforced.run([...args, '--enforced', '8', '--out', out], io);
    expect(code, io.err).toBe(EXIT.invalid);
    const [file] = await readdir(out);
    const record = benchRecordSchema.parse(
      JSON.parse(await readFile(join(out, file!), 'utf8')) as unknown,
    );
    expect(record.validity.status).toBe('INVALID');
    expect(record.validity.reasons).toEqual([
      'enforcement: 8 GB requested, not applied: vm_stat is unreadable, so the baseline is unknown',
    ]);

    // P0-60: with --require-enforced the same run stops before an engine starts.
    const required = capture();
    const stopped = join(dir, 'cap-required');
    const more = ['--enforced', '8', '--require-enforced', '--out', stopped];
    expect(await unenforced.run([...args, ...more], required)).toBe(EXIT.usage);
    expect(required.err).toContain('no engine started. enforcement: 8 GB requested, not applied');
    await expect(readdir(stopped)).rejects.toThrow('ENOENT');
  },
  within(60_000),
);

describe('memfit bench --matrix (P0-59)', () => {
  let file = '';
  beforeAll(async () => {
    file = join(dir, 'matrix.json');
    const cell = { recipe, model, reps: 1, workloads: ['sustained'] };
    await writeFile(
      file,
      JSON.stringify({
        out: join(dir, 'matrix-out'),
        passes: 2,
        order: 'interleaved',
        maxCellMinutes: 60,
        cells: [
          { ...cell, ctx: 2048 },
          { ...cell, ctx: 3072 },
        ],
      }),
    );
  });

  it('names every flag and matrix key in the help', async () => {
    const io = capture();
    await command.run(['--help'], io);
    for (const name of ['--only', '--from', '--retry-crashed'])
      expect(io.out).toContain(`\n  ${name}`);
    for (const key of ['passes', 'order', 'seed', 'maxCellMinutes'])
      expect(io.out).toContain(`"${key}": `);
  });

  it.each([
    [['--only', '1,3'], 'cell 3 does not exist'],
    [['--from', '3'], 'cell 3 does not exist'],
    [['--only', '0'], '--only must be a positive integer'],
    [['--only', '1,'], '--only must be a positive integer'],
    [['--only', '1', '--from', '2'], 'choose --only or --from'],
  ])('AC5: rejects %j with exit 2', async (args, message) => {
    const io = capture();
    expect(await command.run(['--matrix', file, ...args], io)).toBe(EXIT.usage);
    expect(io.err).toContain(message);
    expect(io.out).toBe('');
  });

  it(
    'AC5: runs the cells named and prints the time per cell, also as JSON',
    async () => {
      const io = capture();
      const quiet = quietCommand();
      const code = await quiet.run(['--matrix', file, '--only', '2', '--json'], io);
      expect(code, io.err).toBe(EXIT.ok);
      const { cells } = JSON.parse(io.out) as { cells: { elapsedMs: number }[] };
      expect(cells).toMatchObject([
        { index: 1, pass: 1, status: 'valid', attempts: 1 },
        { index: 1, pass: 2, status: 'valid', attempts: 1 },
      ]);
      expect(cells.every((c) => c.elapsedMs > 0)).toBe(true);
      const text = capture();
      expect(await quiet.run(['--matrix', file, '--from', '2'], text), text.err).toBe(EXIT.ok);
      expect(text.out).toMatch(
        /^Cell 2 pass 1: resumed \(0 attempts\) {2}\d+\.\d s\nCell 2 pass 2: resumed .* s\n$/,
      );
    },
    within(60_000),
  );
});

describe('memfit bench --recheck (P0-63)', () => {
  let home: string;
  let engine: string;
  /** Installs FakeEngine at `version`; its recipe is the one the rows name. */
  async function install(version: string) {
    const fixture = JSON.parse(await readFile(recipe, 'utf8')) as {
      versionProbe: { argv: string[] };
    };
    fixture.versionProbe.argv.push('--engine-version', version);
    await writeFile(engine, JSON.stringify(fixture));
  }
  const bench = (peak = 1) => {
    // A clock that ticks once per call: equal builds give equal rows on any host.
    let tick = 0;
    return quietCommand({
      home,
      lockPath: join(home, 'bench.lock'),
      now: () => ++tick,
      keepAwake: () => () => {},
      sampler: async (pid, options) => ({
        ...(await fakeSampler(pid, options)),
        samples: [
          {
            tMs: 0,
            footprintBytes: peak,
            modelResidentBytes: null,
            swapUsedBytes: 0,
            compressedBytes: 0,
            pressure: 'normal',
          },
        ],
        peakCp6Bytes: peak,
      }),
    });
  };
  const recheck = async (args: string[], peak?: number) => {
    const io = capture();
    const code = await bench(peak).run(['--recheck', join(home, 'rows'), ...args], io);
    return { code, out: io.out, err: io.err };
  };
  /** One row at 1.0.0 of a model that is then in the store, or only at `file`. */
  async function measure(file: string) {
    const args = ['--recipe', engine, '--model', file, '--ctx', '2048', '--reps', '1', '--quiet'];
    const io = capture();
    const more = ['--workload', 'sustained', '--out', join(home, 'rows')];
    expect(await bench().run([...args, ...more], io), io.err).toBe(EXIT.ok);
  }
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-recheck-'));
    engine = join(home, 'fake-engine.json');
    await mkdir(join(home, '.memfit', 'models', 'tiny-q4'), { recursive: true });
    await writeFile(join(home, '.memfit', 'models', 'tiny-q4', 'tiny.gguf'), 'the stored model\n');
    await install('1.0.0');
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  it(
    'AC1, AC2: measures again only after an update, and exits 1 for a larger build',
    async () => {
      await measure('tiny-q4');
      const current = await recheck([]);
      expect(current.code, current.err).toBe(EXIT.ok);
      expect(current.out).toMatch(/^current: fake-engine tiny\.gguf .* 1\.0\.0 /);
      expect(await readdir(join(home, 'rows'))).toHaveLength(1);

      await install('2.0.0');
      const dry = await recheck(['--dry-run']);
      expect(dry.code, dry.err).toBe(EXIT.ok);
      expect(dry.out).toMatch(/^would run: .* 1\.0\.0 → 2\.0\.0 .*\nConfigurations: 1 to run\n$/);
      const other = ['--out', join(home, 'larger')];
      const larger = await recheck([...other, '--json'], 2);
      expect(larger.code, larger.err).toBe(EXIT.failure);
      expect(JSON.parse(larger.out)).toMatchObject({
        rows: [
          {
            status: 'regression',
            workload: 'sustained',
            was: { version: '1.0.0' },
            now: { version: '2.0.0' },
            reasons: ['peak memory +100.0%'],
          },
        ],
      });
      const same = await recheck([]);
      expect(same.code, same.err).toBe(EXIT.ok);
      expect(same.out).toMatch(/^no regression: .* 1\.0\.0 → 2\.0\.0 /);
      expect((await recheck([])).out).toContain('Configurations: 1 current');
    },
    within(90_000),
  );

  it(
    'AC3: reports a model that is not in the store, runs the others, and takes it from --model',
    async () => {
      const file = join(home, 'elsewhere.gguf');
      await writeFile(file, 'a model beside the store\n');
      await measure(file);
      await install('2.0.0');
      const none = await recheck([]);
      expect(none.code, none.err).toBe(EXIT.invalid);
      expect(none.out).toMatch(/^SKIPPED: .*elsewhere\.gguf .*not in the store.*--model/);
      const given = await recheck(['--dry-run', '--model', file]);
      expect(given.code, given.err).toBe(EXIT.ok);
      expect(given.out).toContain('Configurations: 1 to run');

      await install('1.0.0');
      await measure('tiny-q4');
      await install('2.0.0');
      const mixed = await recheck([]);
      expect(mixed.code, mixed.err).toBe(EXIT.ok);
      expect(mixed.out).toContain('Configurations: 1 without a regression, 1 skipped');
    },
    within(90_000),
  );

  it.each([
    [['--recheck', 'missing-dir'], '--recheck is not a directory: missing-dir'],
    [['--recheck'], 'argument missing'],
    [['--recheck', tmpdir(), '--ctx', '4096'], "Unknown option '--ctx'"],
    [['--recheck', tmpdir(), '--engine-dir', 'missing-dir'], '--engine-dir is not a directory'],
    [['--recheck', tmpdir(), '--model', 'unknown'], "in the store is called 'unknown'"],
    [['--recheck', tmpdir(), '--model', './missing.gguf'], '--model does not exist'],
  ])('exits 2 for %j', async (args, message) => {
    const io = capture();
    expect(await bench().run(args, io)).toBe(EXIT.usage);
    expect(io.err).toContain(message);
    expect(io.out).toBe('');
  });

  it('chooses the exit code from the worst row that has an answer', () => {
    const exit = (...rows: Partial<RecheckResult>[]) => recheckExit(rows as RecheckResult[]);
    const dead = { status: 'not-measured', failed: true } as const;
    expect(exit()).toBe(EXIT.invalid);
    expect(exit({ status: 'current' })).toBe(EXIT.ok);
    expect(exit({ status: 'ok' }, { status: 'not-measured' }, { status: 'skipped' })).toBe(EXIT.ok);
    expect(exit({ status: 'ok' }, { status: 'regression' })).toBe(EXIT.failure);
    expect(exit({ status: 'ok' }, dead)).toBe(EXIT.failure);
    expect(exit({ status: 'current' }, dead)).toBe(EXIT.invalid);
    expect(exit({ status: 'skipped' })).toBe(EXIT.invalid);
  });

  it('is in the help', async () => {
    const io = capture();
    await bench().run(['--help'], io);
    expect(io.out).toContain('\n  --recheck <dir>');
  });
});

describe('memfit bench --model <id> (P0-62)', () => {
  let home: string;
  let store: string;
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-bench-store-'));
    store = join(home, '.memfit', 'models');
    const files = {
      'tiny-q4': ['tiny.gguf'],
      split: ['big-00001-of-00002.gguf', 'big-00002-of-00002.gguf'],
      several: ['a.gguf', 'b.gguf'],
    };
    for (const [id, names] of Object.entries(files)) {
      await mkdir(join(store, id), { recursive: true });
      for (const name of names) await writeFile(join(store, id, name), 'not a real model\n');
    }
    await mkdir(join(store, 'imported'));
    await symlink(model, join(store, 'imported', 'dummy.gguf'));
    await mkdir(join(store, 'gone'));
    await symlink(join(home, 'nowhere.gguf'), join(store, 'gone', 'gone.gguf'));
  });
  afterAll(() => rm(home, { recursive: true, force: true }));

  it('AC1: resolves an id to its file, a split model to its first part', async () => {
    const at = (path: string) => realpath(path);
    expect(await resolveModel('tiny-q4', store)).toBe(await at(join(store, 'tiny-q4/tiny.gguf')));
    expect(await resolveModel('split', store)).toBe(
      await at(join(store, 'split/big-00001-of-00002.gguf')),
    );
    expect(await resolveModel('imported', store)).toBe(await at(model));
  });

  it('leaves a path as it is, also one that does not exist', async () => {
    for (const path of [model, './tiny-q4', join(dir, 'missing'), 'missing.gguf'])
      expect(await resolveModel(path, store)).toBe(path);
  });

  it.each([
    ['unknown', "no file and no model in the store is called 'unknown'"],
    ['several', 'pass the path of one: a.gguf, b.gguf'],
    ['gone', "the file of model 'gone' is gone"],
  ])('AC1: exits 2 for the id %s', async (id, message) => {
    const io = capture();
    const bench = createBenchCommand(() => ({
      ...defaultCollaborators(),
      home,
      lockPath: join(home, 'bench.lock'),
    }));
    expect(await bench.run(['--recipe', recipe, '--model', id], io)).toBe(EXIT.usage);
    expect(io.err).toContain(message);
    expect(io.out).toBe('');
  });

  it('AC1: measures the file of the id', async () => {
    const io = capture();
    const out = join(home, 'out');
    const args = ['--recipe', recipe, '--model', 'tiny-q4', '--reps', '1', '--ctx', '4096'];
    const bench = createBenchCommand(() => ({
      ...defaultCollaborators(),
      home,
      probeHost: () => Promise.resolve(HOST),
      sampler: fakeSampler,
      lockPath: join(home, 'bench.lock'),
    }));
    const code = await bench.run([...args, '--workload', 'sustained', '--out', out], io);
    expect(io.err).not.toContain('memfit bench: no ');
    expect(code).toBe(EXIT.invalid);
    const [file] = await readdir(out);
    const record = benchRecordSchema.parse(JSON.parse(await readFile(join(out, file!), 'utf8')));
    expect(record.engine.argv.some((arg) => arg.endsWith('tiny-q4/tiny.gguf'))).toBe(true);
    expect(record.command).toContain('tiny-q4');
  });
});

describe('memfit bench: progress (P0-62)', () => {
  const small = ['--reps', '2', '--ctx', '4096'];
  const args = (out: string) => ['--recipe', recipe, '--model', model, ...small, '--out', out];

  it(
    'prints one line per phase and per repetition on stderr, in order',
    async () => {
      const io = capture();
      const out = join(dir, 'progress');
      const code = await quietCommand().run([...args(out), '--workload', 'sustained'], io);
      expect(code, io.err).toBe(EXIT.ok);
      const lines = io.err.trim().split('\n');
      const value = String.raw`\d+(\.\d+)? tok/s`;
      const expected = [
        'sustained: pre-flight',
        'sustained: cache phase \\(warm\\)',
        'sustained: engine start',
        String.raw`sustained: engine ready after \d+\.\d s, measuring`,
        `sustained: repetition 1/2: ${value}`,
        `sustained: repetition 2/2: ${value}`,
      ];
      expect(lines).toHaveLength(expected.length);
      expected.forEach((line, i) =>
        expect(lines[i]).toMatch(new RegExp(`^memfit bench: ${line}$`)),
      );
      expect(io.out).not.toContain('repetition');
    },
    within(60_000),
  );

  it(
    'AC3: --quiet prints no progress and keeps the errors and the result',
    async () => {
      const io = capture();
      const failing = quietCommand({
        validity: () => Promise.resolve({ status: 'not-run', reason: 'validity: not run' }),
      });
      const run = [...args(join(dir, 'no-progress')), '--workload', 'sustained', '--quiet'];
      expect(await failing.run(run, io)).toBe(EXIT.invalid);
      expect(io.err).toBe('');
      expect(io.out).toContain('INVALID');
      const lost = capture();
      const missing = ['--recipe', recipe, '--model', join(dir, 'missing.gguf'), '--quiet'];
      expect(await quietCommand().run(missing, lost)).toBe(EXIT.failure);
      expect(lost.err).toContain('missing.gguf');
    },
    within(60_000),
  );
});

it(
  'AC3: --json prints the final values of a measured run, and only them, on stdout',
  async () => {
    const out = join(dir, 'summary-json');
    const args = ['--recipe', recipe, '--model', model, '--reps', '1', '--ctx', '20000', '--json'];
    const names = ['--workload', 'sustained', '--workload', 'decode-32k'];
    const io = capture();
    const code = await quietCommand({
      validity: () => Promise.resolve({ status: 'not-run', reason: 'validity: not run' }),
    }).run([...args, ...names, '--out', out], io);
    expect(code, io.err).toBe(EXIT.invalid);
    const summary = runSummarySchema.parse(JSON.parse(io.out));
    const [file] = await readdir(out);
    expect(summary).toMatchObject({
      rows: [
        {
          workload: 'sustained',
          status: 'INVALID',
          reasons: ['validity: not run'],
          unit: 'tok/s',
          peakBytes: 1,
          capBytes: null,
          headroomBytes: null,
          path: join(out, file!),
        },
      ],
      skipped: ['decode-32k'],
    });
  },
  within(60_000),
);

describe('memfit bench --when-valid (P0-62)', () => {
  const small = ['--reps', '1', '--ctx', '4096', '--workload', 'sustained', '--quiet'];
  const args = (out: string) => ['--recipe', recipe, '--model', model, ...small, '--out', out];
  /** A host on battery for the first `polls` probes; only the wait moves the clock. */
  const onBattery = (polls: number, calls: string[]) => {
    let probes = 0;
    let skippedMs = 0;
    return quietCommand({
      probeHost: () =>
        Promise.resolve({ ...HOST, power: probes++ < polls ? 'battery' : HOST.power }),
      now: () => performance.now() + skippedMs,
      wait: (ms) => {
        skippedMs += ms;
        calls.push('wait');
        return Promise.resolve();
      },
    });
  };

  it('takes minutes, and 30 without a number', () => {
    const base = ['--recipe', 'r', '--model', 'm'];
    expect(parseBenchArgs([...base, '--when-valid', '5']).whenValidMinutes).toBe(5);
    expect(parseBenchArgs([...base, '--when-valid=7']).whenValidMinutes).toBe(7);
    expect(parseBenchArgs([...base, '--when-valid']).whenValidMinutes).toBe(30);
    expect(parseBenchArgs(['--when-valid', ...base]).whenValidMinutes).toBe(30);
    expect(parseBenchArgs(base)).not.toHaveProperty('whenValidMinutes');
  });

  it(
    'AC4: starts once the pre-flight turns valid',
    async () => {
      const io = capture();
      const calls: string[] = [];
      const out = join(dir, 'when-valid');
      const code = await onBattery(2, calls).run([...args(out), '--when-valid', '5'], io);
      expect(code, io.err).toBe(EXIT.ok);
      expect(calls).toEqual(['wait', 'wait']);
      expect(io.err).toContain('waiting up to 5 min for a valid pre-flight: on battery\n');
      expect(await readdir(out)).toHaveLength(1);
    },
    within(60_000),
  );

  it('AC4: exits 2 at its limit, with nothing measured and the lock released', async () => {
    const io = capture();
    const out = join(dir, 'never-valid');
    const code = await onBattery(Infinity, []).run([...args(out), '--when-valid', '1'], io);
    expect(code).toBe(EXIT.usage);
    expect(io.err).toContain('still INVALID after 1 min, nothing was measured: on battery');
    expect(io.out).toBe('');
    await expect(readdir(out)).rejects.toThrow('ENOENT');
    await expect(readFile(join(dir, 'bench.lock'))).rejects.toThrow('ENOENT');
  });
});

describe('memfit bench: Ctrl-C (P0-62)', () => {
  it(
    'AC5: leaves no engine, no ballast and no lock, and exits 130',
    async () => {
      const home = join(dir, 'interrupted');
      const slow = join(home, 'fake-engine.json');
      await mkdir(home);
      const fixture = JSON.parse(await readFile(recipe, 'utf8')) as { launch: { argv: string[] } };
      // Slow enough that the interrupt arrives while a request is being answered.
      fixture.launch.argv = fixture.launch.argv.map((arg) => (arg === '1000' ? '20' : arg));
      await writeFile(slow, JSON.stringify(fixture));
      const args = ['--recipe', slow, '--model', model, '--ctx', '4096', '--workload', 'sustained'];
      const out = join(home, 'out');
      const result = await benchProcess(home, [...args, '--out', out], 'interrupt').done;
      expect(result.code, JSON.stringify(result)).toBe(130);
      expect(result.stderr).toContain('memfit bench: interrupted by SIGINT');
      const engine = Number(/engine (\d+) started/.exec(result.stderr)?.[1]);
      const ballast = Number(/ballast (\d+) released/.exec(result.stderr)?.[1]);
      expect(engine).toBeGreaterThan(1);
      expect(ballast).toBeGreaterThan(1);
      for (const pid of [engine, ballast]) expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
      expect(await readdir(join(home, '.memfit'), { recursive: true })).toEqual(['run']);
      await expect(readdir(out)).rejects.toThrow(/ENOENT/);
    },
    within(60_000),
  );

  it('gives up the wait for a busy lock', async () => {
    const lockPath = join(dir, 'interrupted.lock');
    await writeFile(lockPath, JSON.stringify({ pid: process.ppid, startedAt: 'earlier' }));
    const controller = new AbortController();
    let disposed = 0;
    let interrupt: (name: NodeJS.Signals) => void = () => undefined;
    const waiting = createBenchCommand(
      () => ({ ...defaultCollaborators(), lockPath }),
      () => ({
        signal: controller.signal,
        onInterrupt: (listener) => {
          interrupt = listener;
          return () => undefined;
        },
        dispose: () => void (disposed += 1),
      }),
    );
    const io = capture();
    const stderr = (text: string) => {
      io.stderr(text);
      if (!text.includes('waiting for the bench lock')) return;
      controller.abort(new Error('interrupted by SIGTERM'));
      interrupt('SIGTERM');
    };
    const args = ['--recipe', recipe, '--model', model, '--wait'];
    expect(await waiting.run(args, { ...io, stderr })).toBe(143);
    expect(disposed).toBe(1);
    // The lock of the other bench stays.
    expect(await readFile(lockPath, 'utf8')).toContain(String(process.ppid));
  });
});

describe('memfit bench --engine-dir (P0-62)', () => {
  let build: string;
  let relative: string;
  /** Host and memory of a run that passes the pre-flight. */
  const ready = createBenchCommand((): BenchCollaborators => ({
    ...defaultCollaborators(),
    home: build,
    probeHost: () => Promise.resolve(HOST),
    probeThermal: () => Promise.resolve('nominal'),
    loadAvg1: () => 0,
    freeMemory: () => 12 * 2 ** 30,
    sampler: fakeSampler,
    lockPath: join(build, 'bench.lock'),
  }));
  const small = ['--reps', '1', '--ctx', '4096', '--workload', 'sustained'];

  beforeAll(async () => {
    build = await mkdtemp(join(tmpdir(), 'memfit-cli-bench-build-'));
    await mkdir(join(build, 'bin'));
    const wrapper = `#!/bin/sh\nexec '${process.execPath}' '${FAKE_ENGINE_BIN}' "$@"\n`;
    await writeFile(join(build, 'bin', 'engine'), wrapper, { mode: 0o755 });
    // Both the engine and its version probe are named relative to the source build.
    const fixture = JSON.parse(await readFile(FAKE_ENGINE_RECIPE, 'utf8')) as {
      id: string;
      launch: { argv: string[] };
      versionProbe: { argv: string[] };
    };
    fixture.id = 'relative';
    fixture.launch.argv.splice(0, 3, 'bin/engine');
    fixture.versionProbe.argv.splice(0, 2, 'bin/engine');
    relative = join(build, 'relative.json');
    await writeFile(relative, JSON.stringify(fixture));
  });
  afterAll(() => rm(build, { recursive: true, force: true }));

  it(
    'AC2: starts a relative program from the directory',
    async () => {
      const io = capture();
      const out = join(build, 'out');
      const args = ['--recipe', relative, '--model', model, ...small, '--out', out];
      expect(await ready.run([...args, '--engine-dir', build], io), io.err).toBe(EXIT.invalid);
      const [file] = await readdir(out);
      const record = benchRecordSchema.parse(JSON.parse(await readFile(join(out, file!), 'utf8')));
      expect(record.engine).toMatchObject({ recipeId: 'relative', version: '0.0.0' });
      expect(record.engine.argv[0]).toBe('bin/engine');
      expect(record.command).toContain('--engine-dir');

      // Without the flag the program is looked up in our own directory, where it is not.
      const lost = capture();
      const missing = join(build, 'missing');
      expect(await ready.run([...args.slice(0, -1), missing], lost)).toBe(EXIT.failure);
      await expect(readdir(missing)).rejects.toThrow();
    },
    within(60_000),
  );

  it(
    'AC2: a dry run probes the program in the directory',
    async () => {
      const args = ['--recipe', relative, '--model', model, ...small, '--dry-run', '--json'];
      const engine = async (extra: string[]) => {
        const io = capture();
        await ready.run([...args, ...extra], io);
        expect(io.err).toBe('');
        return (JSON.parse(io.out) as { tools: { engine: unknown } }).tools.engine;
      };
      expect(await engine(['--engine-dir', build])).toEqual({ found: true, version: '0.0.0' });
      expect(await engine([])).toEqual({ found: false, version: null });
    },
    within(60_000),
  );

  it(
    'AC2: a matrix cell takes the directory as "engineDir"',
    async () => {
      const file = join(build, 'matrix.json');
      const cell = { recipe: relative, model, ctx: 4096, reps: 1, workloads: ['sustained'] };
      const cells = [{ ...cell, engineDir: build }];
      await writeFile(file, JSON.stringify({ out: join(build, 'matrix-out'), cells }));
      const io = capture();
      const awake = () => () => {};
      const matrix = createBenchCommand((): BenchCollaborators => ({
        ...defaultCollaborators(),
        home: build,
        probeHost: () => Promise.resolve(HOST),
        probeThermal: () => Promise.resolve('nominal'),
        loadAvg1: () => 0,
        freeMemory: () => 12 * 2 ** 30,
        sampler: fakeSampler,
        keepAwake: awake,
        lockPath: join(build, 'bench.lock'),
      }));
      expect(await matrix.run(['--matrix', file], io), io.err).toBe(EXIT.invalid);
      const names = await readdir(join(build, 'matrix-out'));
      const name = names.find((entry) => entry.endsWith('.json'));
      const text = await readFile(join(build, 'matrix-out', name!), 'utf8');
      expect(benchRecordSchema.parse(JSON.parse(text)).command).toContain('--engine-dir');
    },
    within(60_000),
  );

  it.each([
    ['a file', () => model],
    ['nothing', () => join(build, 'nowhere')],
  ])('exits 2 when the directory is %s', async (_, path) => {
    const io = capture();
    const args = ['--recipe', relative, '--model', model, '--engine-dir', path()];
    expect(await ready.run(args, io)).toBe(EXIT.usage);
    expect(io.err).toContain(`--engine-dir is not a directory: ${path()}`);
  });
});

describe('memfit bench --dry-run thresholds and busiest processes (P0-62)', () => {
  const asked = ['--recipe', '', '--model', '', '--workload', 'sustained', '--dry-run'];
  const args = () => asked.with(1, recipe).with(3, model);
  const preview = async (load: number, more: string[] = []) => {
    const io = capture();
    let calls = 0;
    const busiest = () => {
      calls += 1;
      return Promise.resolve([{ name: 'indexer', cpuPct: 250 }]);
    };
    const code = await quietCommand({ loadAvg1: () => load, busiest }).run(
      [...args(), ...more],
      io,
    );
    return { code, io, calls };
  };

  it('prints the thresholds, and no process while the load is fine', async () => {
    const { code, io, calls } = await preview(0);
    expect(code, io.err).toBe(EXIT.ok);
    expect(io.out).toContain('Thresholds:\n- AC power: required\n');
    expect(io.out).toContain('- background load: at most 0.25 per core\n');
    expect(calls).toBe(0);
    expect(io.err).toBe('');
  });

  it('names the busiest processes on stderr when the load fails', async () => {
    const { code, io } = await preview(1000);
    expect(code).toBe(EXIT.usage);
    expect(io.err).toBe('Busiest processes (CPU, 100 % is one core):\n- indexer 250.0 %\n');
    expect(io.out).toContain('background load 1000.00');
    expect(io.out).not.toContain('indexer');
  });

  it('keeps both out of --json', async () => {
    const { io, calls } = await preview(1000, ['--json']);
    expect(JSON.parse(io.out)).toMatchObject({ status: 'INVALID' });
    expect(calls).toBe(0);
    expect(io.err).toBe('');
  });
});
