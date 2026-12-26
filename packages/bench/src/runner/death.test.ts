import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BENCH_RECORD_ID_OMIT,
  benchFailureSchema,
  benchRecordSchema,
  verifySeal,
  type BenchFailure,
  type MemorySeries,
} from '@memfit/contracts';
import { FAKE_ENGINE_BIN, FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { pidIsAlive } from '../lock/index.ts';
import type { CachePhase } from '../phases/cache/index.ts';
import { readFailures } from '../record/index.ts';
import { compareRecords, makeReport, reportInputs } from '../record/report.ts';
import { engineDeath, exitOf } from './death.ts';
import { dryRun, readRecords } from './dry-run.ts';
import { matrixFakes } from './fixtures/matrix.ts';
import {
  openRecipeEngine,
  runBench,
  type BenchCollaborators,
  type BenchFlags,
  type LaunchedEngine,
} from './index.ts';
import { matrixSchema, runMatrix } from './matrix.ts';

const REPO_ROOT = resolve(dirname(FAKE_ENGINE_BIN), '..', '..');
// Several engine starts in one test; wider on a loaded host, as in runner.test.ts.
const TIMEOUT_MS = (loadavg()[0] ?? 0) > availableParallelism() ? 180_000 : 30_000;

let dir = '';
let model = '';
let runs = 0;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-death-'));
  model = join(dir, 'dummy-Q4_K_M.gguf');
  await writeFile(model, 'not a real model');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type RecipeFile = { launch: { argv: string[] }; health: { timeoutMs: number } };

/** The FakeEngine recipe with extra launch flags: a real child process with a real exit. */
async function recipeWith(name: string, extra: string[], timeoutMs?: number): Promise<string> {
  const recipe = JSON.parse(await readFile(FAKE_ENGINE_RECIPE, 'utf8')) as RecipeFile;
  recipe.launch.argv.push(...extra);
  if (timeoutMs !== undefined) recipe.health.timeoutMs = timeoutMs;
  // The file name has to match the recipe id.
  const path = join(dir, 'recipes', name, 'fake-engine.json');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(recipe));
  return path;
}

/** One run in its own directory, with a counted ballast and every engine pid it started. */
function setup(name: string, overrides: Partial<BenchCollaborators> = {}) {
  // A retry of the same test starts with an empty directory.
  const out = join(dir, `${name}-${++runs}`);
  const seen = { pids: [] as number[], placed: 0, released: 0 };
  // A fake cap: enforced as the real phase reports it, with a ballast that has to go.
  const cache: CachePhase = async (context) => {
    seen.placed++;
    return {
      status: 'done',
      report: {
        cache: { state: context.cacheState, residencyBeforePct: null, method: 'none' },
        enforcement: {
          mode: 'enforced',
          capBytes: 8 * 2 ** 30,
          ballastBytes: 2 ** 30,
          wiredVerified: true,
        },
        release: async () => {
          seen.released++;
        },
      },
    };
  };
  const fakes = matrixFakes(out);
  const c: BenchCollaborators = {
    ...fakes,
    home: dir,
    warn: () => undefined,
    cache,
    ...overrides,
    sampler: (pid, options) => {
      seen.pids.push(pid);
      return (overrides.sampler ?? fakes.sampler)(pid, options);
    },
  };
  const expectClean = (engines: number) => {
    expect(seen.pids).toHaveLength(engines);
    for (const pid of seen.pids) expect(pidIsAlive(pid)).toBe(false);
    expect(seen.released).toBe(seen.placed);
    expect(existsSync(c.lockPath)).toBe(false);
  };
  return { out, c, seen, expectClean };
}

function flags(recipe: string, out: string, extra: Partial<BenchFlags> = {}): BenchFlags {
  return {
    recipe,
    model,
    ctx: 32768,
    reps: 2,
    parity: false,
    out,
    enforcedGb: 8,
    workloads: ['sustained'],
    ...extra,
  };
}

const bench = (f: BenchFlags, c: BenchCollaborators) =>
  runBench({ flags: f, command: ['memfit', 'bench'] }, c);

/** The only failure document of a run, checked on disk: schema, seal and file name. */
async function onlyFailure(out: string): Promise<BenchFailure> {
  const files = await readdir(join(out, 'failures'));
  expect(files).toHaveLength(1);
  const document = benchFailureSchema.parse(
    JSON.parse(await readFile(join(out, 'failures', files[0]!), 'utf8')),
  );
  expect(verifySeal(document, { omit: BENCH_RECORD_ID_OMIT })).toEqual({
    idOk: true,
    hashOk: true,
  });
  expect(files[0]).toBe(`${document.id}.json`);
  return document;
}

describe('failure document (P0-58)', () => {
  it(
    'AC1, AC4: an engine killed after some tokens leaves a sealed document in measure',
    async () => {
      const { out, c, expectClean } = setup('measure');
      const recipe = await recipeWith('measure', [
        '--die-after-tokens',
        '20',
        '--die-with',
        'SIGKILL',
      ]);
      const run = await bench(flags(recipe, out, { cache: 'uncached' }), c);
      const document = await onlyFailure(out);
      expect(run).toMatchObject({ records: [], paths: [], skipped: [] });
      expect(run.failures).toEqual([
        { document, path: join(out, 'failures', `${document.id}.json`) },
      ]);
      expect(document).toMatchObject({
        phase: 'measure',
        exit: { class: 'signal', signal: 'SIGKILL' },
        configuration: { workload: 'sustained', enforcedGb: 8 },
        enforcement: { mode: 'enforced', capBytes: 8 * 2 ** 30 },
        engine: { recipeId: 'fake-engine', version: '0.0.0' },
        model: { file: 'dummy-Q4_K_M.gguf' },
      });
      expect(document.memory.samples.length).toBeGreaterThan(0);
      expect(document.reasons[0]).toBe('engine ended in measure: signal SIGKILL');
      expect(document.engine.argv).toContain('${port}');
      expectClean(1);
    },
    TIMEOUT_MS,
  );

  it(
    'AC2, AC4: an engine that exits at launch leaves a document in launch',
    async () => {
      const { out, c, expectClean } = setup('launch');
      const recipe = await recipeWith('launch', ['--die-launch-ms', '20', '--die-with', '3']);
      const run = await bench(flags(recipe, out), c);
      expect(run.records).toEqual([]);
      expect(await onlyFailure(out)).toMatchObject({
        phase: 'launch',
        exit: { class: 'exit-code', code: 3 },
        reasons: ['engine ended in launch: exit code 3'],
      });
      expectClean(1);
    },
    TIMEOUT_MS,
  );

  it(
    'an engine that is never healthy is a timeout in launch',
    async () => {
      const { out, c, expectClean } = setup('unhealthy');
      const recipe = await recipeWith('unhealthy', ['--load-ms', '600000'], 1500);
      await bench(flags(recipe, out), c);
      expect(await onlyFailure(out)).toMatchObject({ phase: 'launch', exit: { class: 'timeout' } });
      expectClean(1);
    },
    TIMEOUT_MS,
  );

  it(
    'AC3, AC4: a healthy run writes no failure document',
    async () => {
      const { out, c, expectClean } = setup('healthy');
      const run = await bench(flags(FAKE_ENGINE_RECIPE, out), c);
      expect(run.records).toHaveLength(1);
      expect(run.failures).toEqual([]);
      expect(existsSync(join(out, 'failures'))).toBe(false);
      expectClean(1);
    },
    TIMEOUT_MS,
  );

  it(
    'tells the warm-up from the first measured request',
    async () => {
      const { out, c, expectClean } = setup('warm-up');
      const recipe = await recipeWith('warm-up', ['--die-after-tokens', '1']);
      await bench(flags(recipe, out, { cache: 'warm' }), c);
      expect((await onlyFailure(out)).phase).toBe('warm-up');
      expectClean(1);

      const later = setup('warm-measure');
      const longer = await recipeWith('warm-measure', ['--die-after-tokens', '20']);
      await bench(flags(longer, later.out, { cache: 'warm' }), later.c);
      expect((await onlyFailure(later.out)).phase).toBe('measure');
      later.expectClean(1);
    },
    TIMEOUT_MS,
  );

  it(
    'a death in the sizing pass gives every workload without a size its own document',
    async () => {
      const { out, c, seen, expectClean } = setup('sizing');
      const recipe = await recipeWith('sizing', [
        '--die-after-tokens',
        '1',
        '--die-with',
        'SIGKILL',
      ]);
      const run = await bench(
        flags(recipe, out, { workloads: ['decode-8k', 'ttft-warm-16k'], reps: 1 }),
        c,
      );
      expect(run.records).toEqual([]);
      expect(run.failures.map((f) => f.document.configuration.workload)).toEqual([
        'decode-8k',
        'ttft-warm-16k',
      ]);
      for (const { document } of run.failures) {
        expect(document).toMatchObject({
          phase: 'sizing',
          exit: { class: 'signal', signal: 'SIGKILL' },
          enforcement: { mode: 'unenforced' },
        });
        expect(document.memory.samples.length).toBeGreaterThan(0);
        expect(document.reasons).toContain('enforcement: 8 GB requested, not applied');
      }
      expect(seen.placed).toBe(0);
      expectClean(1);
    },
    TIMEOUT_MS,
  );

  it(
    'a death in the parity phase is not hidden by its not-run outcome',
    async () => {
      const { out, c, seen, expectClean } = setup('parity', {
        parity: async () => {
          process.kill(seen.pids.at(-1)!, 'SIGKILL');
          return { status: 'not-run', reason: 'parity: request failed' };
        },
      });
      const run = await bench(flags(FAKE_ENGINE_RECIPE, out, { parity: true }), c);
      expect(run.records).toEqual([]);
      expect(await onlyFailure(out)).toMatchObject({
        phase: 'parity',
        exit: { class: 'signal', signal: 'SIGKILL' },
      });
      expectClean(1);
    },
    TIMEOUT_MS,
  );

  it(
    'names the cold trial that ended and goes on with the next workload',
    async () => {
      const { out, c, expectClean } = setup('cold');
      const dying = await recipeWith('cold', ['--die-launch-ms', '20']);
      let launches = 0;
      const mixed: BenchCollaborators = {
        ...c,
        openEngine: async (path) => {
          const healthy = await openRecipeEngine(path, { cwd: REPO_ROOT });
          const broken = await openRecipeEngine(dying, { cwd: REPO_ROOT });
          return {
            ...healthy,
            launch: (...args) => (++launches === 2 ? broken : healthy).launch(...args),
          };
        },
      };
      const run = await bench(
        flags(FAKE_ENGINE_RECIPE, out, {
          cache: 'cold',
          workloads: ['sustained', 'prefill-cold-12k'],
          reps: 2,
        }),
        mixed,
      );
      // Launch 1 is the sizing pass, launch 2 the first cold trial of `sustained`.
      expect(run.records.map((r) => r.workload.name)).toEqual(['prefill-cold-12k']);
      const document = await onlyFailure(out);
      expect(document).toMatchObject({ phase: 'launch', configuration: { workload: 'sustained' } });
      expect(document.reasons).toContain('cold trial 1 of 2');
      expectClean(4);
    },
    TIMEOUT_MS,
  );
});

describe('engineDeath', () => {
  const engine = (exited?: LaunchedEngine['exited']): LaunchedEngine => ({
    // Port 9 (discard) on loopback: nothing listens there.
    baseUrl: 'http://127.0.0.1:9',
    pid: 1,
    argv: [],
    stop: async () => undefined,
    ...(exited === undefined ? {} : { exited }),
  });

  it('classifies an observed exit, a time limit and a server that is gone', async () => {
    expect(exitOf(0, null)).toEqual({ class: 'exit-code', code: 0 });
    const seen = Promise.resolve(exitOf(null, 'SIGABRT'));
    expect(await engineDeath(engine(seen))).toEqual({ class: 'signal', signal: 'SIGABRT' });
    const slow = new Error('request failed', {
      cause: Object.assign(new Error('late'), { name: 'TimeoutError' }),
    });
    expect(await engineDeath(engine(), slow)).toEqual({ class: 'timeout' });
    expect(await engineDeath(engine())).toEqual({ class: 'refused' });
  });
});

describe('failure documents and the readers of records (P0-58)', () => {
  it(
    'AC5: the matrix cell is INVALID, the log names the document and resume does not repeat it',
    async () => {
      const warnings: string[] = [];
      const { out, c, seen, expectClean } = setup('matrix', {
        warn: (message) => warnings.push(message),
      });
      const recipe = await recipeWith('matrix', ['--die-after-tokens', '20']);
      const matrix = matrixSchema.parse({
        out,
        cells: [recipe, FAKE_ENGINE_RECIPE].map((r) => ({
          recipe: r,
          model,
          ctx: 4096,
          reps: 1,
          cache: 'uncached',
          workloads: ['sustained'],
        })),
      });
      const run = (redoInvalid = false) =>
        runMatrix(matrix, c, { keepAwake: () => () => {}, redoInvalid });

      expect((await run()).map((s) => s.status)).toEqual(['INVALID', 'valid']);
      const document = await onlyFailure(out);
      const log = await readFile(join(out, 'matrix-log.jsonl'), 'utf8');
      expect(log).toContain(`${document.id}.json`);
      expectClean(2);

      expect((await run()).map((s) => s.status)).toEqual(['INVALID', 'resumed']);
      expect(seen.pids).toHaveLength(2);
      expect(warnings.some((w) => w.includes(`${document.id}.json`))).toBe(true);

      // --redo-invalid is the way to measure it anew.
      expect((await run(true)).map((s) => s.status)).toEqual(['INVALID', 'resumed']);
      expect(seen.pids).toHaveLength(3);
      expect(await readdir(join(out, 'failures'))).toHaveLength(2);
    },
    TIMEOUT_MS,
  );

  it(
    'report, compare, dry run and resume never take a failure document as a row',
    async () => {
      const { out, c } = setup('readers');
      const healthy = await bench(flags(FAKE_ENGINE_RECIPE, out), c);
      const recipe = await recipeWith('readers', ['--die-after-tokens', '20']);
      const dead = await bench(flags(recipe, out, { cache: 'uncached' }), c);
      const [{ document, path } = { document: undefined, path: '' }] = dead.failures;
      const ids = healthy.records.map((r) => r.id);

      expect(benchRecordSchema.safeParse(document).success).toBe(false);
      expect((await readRecords(out)).map((r) => r.id)).toEqual(ids);
      const rows = await reportInputs([out]);
      expect(rows.map((r) => r.id)).toEqual(ids);
      expect(JSON.stringify(makeReport(rows))).not.toContain(document!.id);
      expect(JSON.stringify(compareRecords(rows, rows))).not.toContain(document!.id);
      // Named directly, or copied next to the records, it is refused or passed over.
      await expect(reportInputs([path])).rejects.toThrow();
      await writeFile(join(out, 'copied.json'), await readFile(path, 'utf8'));
      expect((await readRecords(out)).map((r) => r.id)).toEqual(ids);

      const plan = await dryRun(flags(recipe, out, { cache: 'uncached' }), c);
      expect(JSON.stringify(plan)).not.toContain(document!.id);
    },
    TIMEOUT_MS,
  );

  it('reads sealed failure documents only', async () => {
    const { out, c } = setup('sealed');
    const recipe = await recipeWith('sealed', ['--die-launch-ms', '20']);
    await bench(flags(recipe, out), c);
    const [first] = await readFailures(out);
    expect(first).toBeDefined();
    const other = join(dir, 'tampered');
    await mkdir(join(other, 'failures'), { recursive: true });
    const memory: MemorySeries = { ...first!.document.memory, peakCp6Bytes: 7 };
    await writeFile(
      join(other, 'failures', 'x.json'),
      JSON.stringify({ ...first!.document, memory }),
    );
    expect(await readFailures(other)).toEqual([]);
    expect(await readFailures(join(dir, 'nowhere'))).toEqual([]);
  });
});
