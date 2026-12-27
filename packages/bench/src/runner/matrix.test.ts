import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadRecipe } from '@memfit/recipes';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { matrixSchema, runMatrix } from './matrix.ts';
import { matrixFakes, testMatrix } from './fixtures/matrix.ts';
import { readRecords } from './dry-run.ts';
import { recordedArgv } from './engine.ts';
import { configuration } from './identity.ts';
import { engineCap } from './types.ts';
import { pidIsAlive } from '../lock/index.ts';

// Each test here runs whole matrix cells against FakeEngine and names its own limit. On a host
// whose load is above its core count those limits are six times wider, as in the other runner
// tests; on a quiet host they are unchanged.
const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

let out = '';
const options = { keepAwake: () => () => {} };
beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'memfit-matrix-'));
});
afterEach(async () => {
  await rm(out, { recursive: true, force: true });
});

it(
  'serializes cells under one lock, resumes only matching complete runs and logs cell failures',
  async () => {
    const c = matrixFakes(out);
    const matrix = testMatrix(out);
    const calls: number[] = [];
    const cache: typeof c.cache = async (context) => {
      expect(existsSync(c.lockPath)).toBe(true);
      calls.push(context.flags.ctx);
      return c.cache(context);
    };
    const run = () => runMatrix(matrix, { ...c, cache }, options);
    expect((await run()).map((s) => s.status)).toEqual(['valid', 'valid', 'valid']);
    expect(calls).toEqual([2048, 3072, 4096]);
    expect(existsSync(c.lockPath)).toBe(false);
    expect((await run()).map((s) => s.status)).toEqual(['resumed', 'resumed', 'resumed']);
    expect(calls).toHaveLength(3);
    matrix.cells[0]!.recipe = 'missing.json';
    matrix.cells[2]!.ctx = 5000;
    expect((await run()).map((s) => s.status)).toEqual(['error', 'resumed', 'valid']);
    expect(await readFile(join(out, 'matrix-log.jsonl'), 'utf8')).toContain('missing.json');
    expect(calls.at(-1)).toBe(5000);
  },
  within(30000),
);

it(
  'stops both children on SIGINT and resumes from cell 2',
  async () => {
    const script = fileURLToPath(new URL('./fixtures/interrupt-matrix.ts', import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [script, out], {
      timeout: within(20000),
    });
    const pids = JSON.parse(stdout) as number[];
    expect(pids).toHaveLength(2);
    for (const pid of pids) expect(pidIsAlive(pid)).toBe(false);
    expect(existsSync(join(out, 'bench.lock'))).toBe(false);
    const rows = await runMatrix(testMatrix(out), matrixFakes(out), options);
    expect(rows.map((s) => s.status)).toEqual(['resumed', 'valid', 'valid']);
  },
  within(35000),
);

it(
  'applies a 20 percent slowdown to all session rows before sealing them',
  async () => {
    const c = matrixFakes(out);
    let elapsed = 0;
    let rate = 1;
    let calls = 0;
    const summaries = await runMatrix(
      { ...testMatrix(out), aa: true },
      {
        ...c,
        now: () => (elapsed += rate),
        cache: async (context) => {
          rate = ++calls === 2 ? 1.25 : 1;
          return c.cache(context);
        },
      },
      options,
    );
    expect(calls).toBe(4);
    expect(summaries.map((s) => s.status)).toEqual(['INVALID', 'INVALID', 'INVALID']);
    const rows = await readRecords(out);
    expect(rows).toHaveLength(4);
    for (const row of rows) expect(row.validity.reasons.join(' ')).toContain('A/A spread');
  },
  within(30000),
);

it(
  'retries invalid cells once after the main pass',
  async () => {
    const c = matrixFakes(out);
    const seen: number[] = [];
    const rows = await runMatrix(
      testMatrix(out),
      {
        ...c,
        cache: async (ctx) => {
          seen.push(ctx.flags.ctx);
          if (seen.length === 2) return { status: 'not-run', reason: 'failed eviction' };
          return c.cache(ctx);
        },
      },
      { ...options, redoInvalid: true },
    );
    expect(seen).toEqual([2048, 3072, 4096, 3072]);
    expect(rows[1]).toMatchObject({ attempts: 2, status: 'valid' });
  },
  within(30000),
);

it(
  'keeps recipe cap independent from the enforced cap',
  async () => {
    const cell = { ...testMatrix(out).cells[0]!, capMib: 4096, enforcedGb: 8, out };
    const recipe = await loadRecipe(FAKE_ENGINE_RECIPE);
    const argv = recordedArgv(
      { ...recipe, launch: { argv: ['node', '${capMib}'] } },
      { ctx: cell.ctx, port: 9000, model: cell.model, capMib: engineCap(cell)! },
    );
    expect(argv).toEqual(['node', '4096']);
    const c = matrixFakes(out);
    const cache = vi.fn(c.cache);
    await runMatrix(
      matrixSchema.parse({
        out,
        cells: [
          {
            recipe: cell.recipe,
            model: cell.model,
            ctx: 2048,
            capMib: 4096,
            enforcedGb: 8,
            reps: 1,
          },
        ],
      }),
      { ...c, cache },
      options,
    );
    expect(cache.mock.calls[0]?.[0].flags.enforcedGb).toBe(8);
  },
  within(15000),
);

it('rejects unknown keys and missing recipes before launch', () => {
  expect(
    matrixSchema.safeParse({ out, cells: [{ recipe: 'x', model: 'y', unknown: true }] }).success,
  ).toBe(false);
  expect(matrixSchema.safeParse({ out, cells: [{ model: 'y' }] }).success).toBe(false);
});

it(
  'runs the canary before regular cells and carries its verdict to every row',
  async () => {
    const c = matrixFakes(out);
    const matrix = testMatrix(out);
    matrix.cells = matrix.cells.slice(0, 1);
    await runMatrix(matrix, c, options);
    const reference = (await readRecords(out))[0]!;
    const next = join(out, 'checked');
    let calls = 0;
    let elapsed = 0;
    const summaries = await runMatrix(
      {
        ...matrix,
        out: next,
        canary: { recipe: FAKE_ENGINE_RECIPE, reference: join(out, reference.id + '.json') },
      },
      {
        ...c,
        cache: async (ctx) => {
          calls++;
          return c.cache(ctx);
        },
        now: () => (elapsed += calls === 1 ? 2 : 1),
      },
      options,
    );
    expect(calls).toBe(2);
    expect(summaries[0]?.status).toBe('INVALID');
    const rows = await readRecords(next);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.validity.reasons.join(' ')).toContain('canary fake-engine');
  },
  within(20000),
);

it('separates build, method inputs and host identity from ephemeral launch details', async () => {
  const c = matrixFakes(out);
  const cell = testMatrix(out).cells[0]!;
  const flags = { ...cell, out, parity: false };
  const session = await c.openEngine(cell.recipe);
  const host = await c.probeHost();
  const build = session.build!;
  const model = 'f'.repeat(64);
  const key = (change = {}, engine = session, machine = host, sha = model) =>
    configuration({ ...flags, ...change }, engine, machine, sha, 'sustained').id;
  expect(build.executableSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(build.scripts).toHaveLength(1);
  expect(key({ out: 'other' }, session, { ...host, swapUsedBytes: 10 })).toBe(key());
  const ids = [
    key(),
    key({ ctx: 4096 }),
    key({ cache: 'cold' }),
    key({ enforcedGb: 8 }),
    key({ capMib: 8192 }),
    key({ reps: 2 }),
    key({}, { ...session, version: 'new' }),
    key({}, session, { ...host, macos: 'new' }),
    key({}, session, host, '0'.repeat(64)),
    key({}, { ...session, build: { ...build, executableSha256: '1'.repeat(64) } }),
    key({}, { ...session, build: { ...build, recipeSha256: '2'.repeat(64) } }),
    ...['-b', '-ub', '-ctk', '-ctv', '-ngl'].map((flag) =>
      key({}, { ...session, build: { ...build, argv: [flag, '4'] } }),
    ),
  ];
  expect(new Set(ids).size).toBe(ids.length);
  const recipe = await loadRecipe(cell.recipe);
  const argv = (port: number) => recordedArgv(recipe, { port, ctx: flags.ctx, model: flags.model });
  expect(argv(3210)).toEqual(argv(4567));
});
