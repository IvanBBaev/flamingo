import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { canonicalSha256, type BenchRecord } from '@memfit/contracts';
import { seriesSampler } from '../sampling/index.ts';
import { readRecords } from './dry-run.ts';
import { matrixFakes } from './fixtures/matrix.ts';
import type { BenchCollaborators } from './index.ts';
import { matrixSchema, runMatrix } from './matrix.ts';
import {
  compareRecheck,
  formatRecheck,
  planRecheck,
  previewRecheck,
  runRecheck,
  type RecheckOptions,
} from './recheck.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
/** A named test limit, wider when the host has more runnable work than cores. */
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

const FIXTURE = fileURLToPath(
  new URL('../../../engine-fake/recipes/fake-engine.json', import.meta.url),
);
const keepAwake = () => () => {};

let dir = '';
let out = '';
let recipe = '';
let model = '';
let c: BenchCollaborators;

/** Installs FakeEngine at `version`, or as the fixture has it. */
async function install(version?: string) {
  const fixture = JSON.parse(await readFile(FIXTURE, 'utf8')) as {
    versionProbe: { argv: string[] };
  };
  if (version) fixture.versionProbe.argv.push('--engine-version', version);
  await writeFile(recipe, JSON.stringify(fixture));
}

/** One valid row per context size, measured with the installed engine. */
async function measure(ctxs: number[], cell: object = {}) {
  const matrix = matrixSchema.parse({
    out,
    cells: ctxs.map((ctx) => ({
      recipe,
      model,
      ctx,
      reps: 1,
      workloads: ['sustained'],
      ...cell,
    })),
  });
  const summaries = await runMatrix(matrix, c, { keepAwake });
  expect(summaries.map((s) => s.status)).toEqual(ctxs.map(() => 'valid'));
}

const plan = (options: Partial<RecheckOptions> = {}, fakes = c) =>
  planRecheck({ dir: out, findModel: async () => model, ...options }, fakes);

/** Fakes whose clock runs `slower` times as fast and whose engine peaks at `peak` bytes. */
function build({ slower = 1, peak = 1024 }): BenchCollaborators {
  let tick = 0;
  return {
    ...c,
    now: () => (tick += slower),
    sampler: seriesSampler({
      source: 'footprint',
      residency: 'vmtouch',
      hz: 10,
      peakCp6Bytes: peak,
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
    }),
  };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-recheck-'));
  out = join(dir, 'rows');
  await mkdir(out);
  recipe = join(dir, 'fake-engine.json');
  model = join(dir, 'model.gguf');
  await writeFile(model, 'not a real model\n');
  await install();
  c = { ...matrixFakes(dir), home: dir };
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it(
  'AC1: measures every old configuration with the new version and compares; then nothing runs',
  async () => {
    await measure([2048, 3072]);
    await measure([4096], { cache: 'uncached', enforcedGb: 8, capMib: 4096 });
    const old = await readRecords(out);
    expect(old).toHaveLength(3);
    expect((await plan()).rows.map((r) => r.status)).toEqual(['current', 'current', 'current']);

    await install('9.9.9');
    const results = await runRecheck(await plan(), c, { keepAwake });
    expect(results.map((r) => [r.status, r.reasons])).toEqual(old.map(() => ['ok', []]));
    expect(results.map((r) => r.now?.version)).toEqual(['9.9.9', '9.9.9', '9.9.9']);
    expect(results.every((r) => r.comparison?.peakCp6Bytes.status === 'within')).toBe(true);
    const rows = await readRecords(out);
    expect(rows).toHaveLength(6);
    // The same cells: only the build differs.
    const cells = (records: BenchRecord[]) =>
      records
        .map(({ configuration }) => {
          const { id: _i, version: _v, recipeSha256: _r, ...rest } = configuration!;
          return canonicalSha256(rest);
        })
        .sort();
    expect(cells(rows.slice(0, 3))).toEqual(cells(old));

    const again = await plan();
    expect(again.rows.map((r) => r.status)).toEqual(['current', 'current', 'current']);
    const engine = { ...c, openEngine: () => Promise.reject(new Error('an engine was opened')) };
    expect((await runRecheck(again, engine)).map((r) => r.status)).toEqual(
      old.map(() => 'current'),
    );
    expect(await readRecords(out)).toHaveLength(6);
  },
  within(60_000),
);

it(
  'takes a new executable digest at the same version for another build',
  async () => {
    await measure([2048]);
    const fakes: BenchCollaborators = {
      ...c,
      openEngine: async (...args) => {
        const session = await c.openEngine(...args);
        return { ...session, build: { ...session.build!, executableSha256: 'f'.repeat(64) } };
      },
    };
    const { rows } = await plan({}, fakes);
    expect(rows.map((r) => r.status)).toEqual(['run']);
    expect(formatRecheck(previewRecheck({ out, rows }))).toMatch(
      /would run: .*\([0-9a-f]{12}\) → .*\(f{12}\)/,
    );
  },
  within(60_000),
);

it(
  'AC2: names a slower and a larger build; a faster and smaller one is no regression',
  async () => {
    await measure([2048]);
    await install('2.0.0');
    const run = async (fakes: BenchCollaborators, name: string) => {
      const to = join(dir, name);
      const [result] = await runRecheck(await plan({ out: to }), fakes, { keepAwake });
      expect(await readRecords(to)).toHaveLength(1);
      return result!;
    };
    const slower = await run(build({ slower: 4 }), 'slower');
    expect(slower.status).toBe('regression');
    expect(slower.reasons).toContainEqual(expect.stringMatching(/^speed -\d+\.\d% \(tok\/s\)$/));
    expect(slower.reasons.join()).not.toContain('memory');
    const larger = await run(build({ peak: 2048 }), 'larger');
    expect(larger).toMatchObject({ status: 'regression', reasons: ['peak memory +100.0%'] });
    expect(formatRecheck([larger])).toContain(
      `REGRESSION: fake-engine model.gguf sustained ctx 2048`,
    );
    const better = await run(build({ slower: 0.25, peak: 512 }), 'better');
    expect(better.comparison?.failed).toContain('speed');
    expect(better).toMatchObject({ status: 'ok', reasons: [] });
  },
  within(60_000),
);

it(
  'AC3: reports a model that is not found and runs the others',
  async () => {
    await measure([2048]);
    const other = join(dir, 'other.gguf');
    await writeFile(other, 'another model\n');
    await measure([3072], { model: other });
    await install('2.0.0');
    const wanted = (await readRecords(out)).find((r) => r.model.file === 'model.gguf')!;
    const found = await plan({
      findModel: async ({ sha256 }) => (sha256 === wanted.model.sha256 ? model : null),
    });
    const results = await runRecheck(found, c, { keepAwake });
    expect(results.map((r) => [r.model, r.status]).sort()).toEqual([
      ['model.gguf', 'ok'],
      ['other.gguf', 'skipped'],
    ]);
    expect(formatRecheck(results)).toMatch(/SKIPPED: .*other\.gguf .*not in the store.*--model/);
  },
  within(60_000),
);

it(
  'reports a row it cannot rebuild, and takes the recipe that is given',
  async () => {
    await measure([2048]);
    const moved = join(dir, 'new', 'fake-engine.json');
    await mkdir(join(dir, 'new'));
    await install('2.0.0');
    await writeFile(moved, await readFile(recipe));
    await rm(recipe);
    expect((await plan()).rows).toMatchObject([
      { status: 'skipped', reason: expect.stringContaining('--recipe') as string },
    ]);
    expect((await plan({ recipes: [moved] })).rows).toMatchObject([
      { status: 'run', cell: { recipe: moved } },
    ]);
    const host = await c.probeHost();
    const updated = { ...c, probeHost: async () => ({ ...host, macos: '99.0' }) };
    expect((await plan({ recipes: [moved] }, updated)).rows).toMatchObject([
      { status: 'skipped', reason: 'not comparable any more, changed since: machineSha256' },
    ]);
  },
  within(60_000),
);

it(
  'measures again after a rollback, and reports an INVALID row and a cell that fails',
  async () => {
    await measure([2048]);
    await install('2.0.0');
    await runRecheck(await plan(), c, { keepAwake });
    // Back at the first version, which has a stored valid row already: it is not resumed.
    await install();
    const back = await runRecheck(await plan(), c, { keepAwake });
    expect(back).toMatchObject([{ status: 'ok', now: { version: back[0]!.now!.version } }]);
    expect(await readRecords(out)).toHaveLength(3);

    await install('3.0.0');
    // The runner waits for a lower load; here each wait moves the clock instead.
    let late = 0;
    const loaded: BenchCollaborators = {
      ...c,
      loadAvg1: () => 1000,
      now: () => c.now() + late,
      wait: async (ms) => void (late += ms),
    };
    const invalid = await runRecheck(await plan(), loaded, { keepAwake });
    expect(invalid).toMatchObject([
      { status: 'not-measured', after: expect.any(String) as string },
    ]);
    expect(invalid[0]!.failed).toBeUndefined();

    const broken = { ...c, cache: () => Promise.reject(new Error('no ballast')) };
    expect(await runRecheck(await plan(), broken, { keepAwake })).toMatchObject([
      { status: 'not-measured', failed: true, reasons: ['no ballast'] },
    ]);
  },
  within(60_000),
);

it(
  'compares the rows it has when it is interrupted',
  async () => {
    await measure([2048, 3072]);
    await install('2.0.0');
    const abort = new AbortController();
    const stopping: BenchCollaborators = {
      ...c,
      writeRecord: async (...args) => {
        const file = await c.writeRecord(...args);
        abort.abort(new Error('stop'));
        return file;
      },
    };
    const results = await runRecheck(await plan(), stopping, { keepAwake, signal: abort.signal });
    expect(results.map((r) => r.status).sort()).toEqual(['not-measured', 'ok']);
    expect(results.find((r) => r.failed)?.reasons).toEqual(['interrupted']);
    expect((await readdir(out)).filter((name) => name.endsWith('.lock'))).toEqual([]);
  },
  within(60_000),
);

it(
  'does not call a row with another prompt a regression',
  async () => {
    await measure([2048]);
    await install('2.0.0');
    const { rows } = await plan();
    const [row] = rows;
    const after = {
      ...row!.record,
      workload: { ...row!.record.workload, promptSha256: 'a'.repeat(64) },
    };
    expect(compareRecheck(row!, after)).toMatchObject({ status: 'not-measured' });
  },
  within(60_000),
);
