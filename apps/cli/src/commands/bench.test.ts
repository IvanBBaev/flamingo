import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultCollaborators, fakeSampler, type BenchCollaborators } from '@memfit/bench';
import { benchRecordSchema, type HostReport } from '@memfit/contracts';
import { FAKE_ENGINE_BIN, FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { EXIT, type CliIo } from '../command.ts';
import { BENCH_DEFAULTS, benchCommand, createBenchCommand, parseBenchArgs } from './bench.ts';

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

function capture(): CliIo & { out: string; err: string } {
  const io = {
    out: '',
    err: '',
    stdout: (text: string) => void (io.out += text),
    stderr: (text: string) => void (io.err += text),
  };
  return io;
}

/** Real recipe engine and FakeEngine; the host probe and sampler stay fakes (no live host state). */
const command = createBenchCommand((): BenchCollaborators => ({
  ...defaultCollaborators(),
  probeHost: () => Promise.resolve(HOST),
  sampler: fakeSampler,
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
        '--parity',
        '--out',
        'o',
      ]),
    ).toEqual({
      recipe: 'r.json',
      model: 'm.gguf',
      ctx: 16384,
      reps: 5,
      cache: 'uncached',
      enforcedGb: 10.5,
      parity: true,
      out: 'o',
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

  it('AC1: --reps 3 on the FakeEngine recipe writes valid records within 5 % of its rates', async () => {
    const out = join(dir, 'out');
    const io = capture();
    const args = ['--recipe', recipe, '--model', model, '--reps', '3', '--out', out];
    expect(await command.run(args, io)).toBe(EXIT.ok);
    expect(io.err).toBe('');

    // The fixture recipe runs FakeEngine at 1000 tok/s decode and 50 000 tok/s prefill.
    const expected: Record<string, number> = {
      'decode-8k': 1000,
      'decode-32k': 1000,
      'prefill-cold-12k': 50_000,
      'ttft-warm-16k': (16_000 / 50_000) * 1000,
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
      expect(Math.abs(record.results.median - target) / target).toBeLessThan(0.05);
    }
    expect(names.sort()).toEqual(Object.keys(expected).sort());
    expect(io.out.trim().split('\n')).toHaveLength(5);
  }, 60_000);
});
