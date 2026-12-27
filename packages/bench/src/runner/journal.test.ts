import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { pidIsAlive } from '../lock/index.ts';
import { reportInputs } from '../record/report.ts';
import { readRecords } from './dry-run.ts';
import { matrixFakes, testMatrix } from './fixtures/matrix.ts';
import type { BenchCollaborators } from './index.ts';
import {
  matrixJournalPath,
  matrixSchema,
  previewMatrix,
  runMatrix,
  type JournalEntry,
} from './matrix.ts';

// Several engine starts in one test; wider on a loaded host, as in runner.test.ts.
const TIMEOUT_MS = (loadavg()[0] ?? 0) > availableParallelism() ? 180_000 : 30_000;

let out = '';
const options = { keepAwake: () => () => {} };
beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'memfit-journal-'));
});
afterEach(async () => {
  await rm(out, { recursive: true, force: true });
});

/** Fakes that note the context size of every measurement; each cell has its own. */
function watched(before: (ctx: number) => void | Promise<void> = () => {}) {
  const fakes = matrixFakes(out);
  const calls: number[] = [];
  const warnings: string[] = [];
  const c: BenchCollaborators = {
    ...fakes,
    warn: (message) => void warnings.push(message),
    cache: async (context) => {
      calls.push(context.flags.ctx);
      await before(context.flags.ctx);
      return fakes.cache(context);
    },
  };
  return { c, calls, warnings };
}

const matrixOf = (change: object) => matrixSchema.parse({ ...testMatrix(out), ...change });
const entries = () =>
  (JSON.parse(readFileSync(matrixJournalPath(out), 'utf8')) as { entries: JournalEntry[] }).entries;
const log = async () =>
  (await readFile(join(out, 'matrix-log.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);

it(
  'AC1: runs the logged order; the same seed gives the same one and a missing seed is drawn',
  async () => {
    const { c, calls, warnings } = watched();
    const seeded = matrixOf({ order: 'shuffled', seed: 3 });
    await runMatrix(seeded, c, options);
    const first = [...calls];
    const next = join(out, 'again');
    calls.length = 0;
    await runMatrix({ ...seeded, out: next }, c, options);
    expect(calls).toEqual(first);
    const [line] = await log();
    expect(line).toMatchObject({ order: 'shuffled', seed: 3, passes: 1 });
    const steps = line!['steps'] as { index: number }[];
    expect(steps.map((s) => seeded.cells[s.index]!.ctx)).toEqual(first);

    // Everything is measured already, so this run only draws and logs.
    await runMatrix(matrixOf({ order: 'shuffled' }), c, options);
    const drawn = (await log()).at(-1)!['seed'];
    expect(drawn).toEqual(expect.any(Number));
    expect(warnings.at(-1)).toContain(`seed ${String(drawn)}`);
  },
  TIMEOUT_MS,
);

it(
  'AC2: two passes give two rows per workload and a resumed run measures only what is missing',
  async () => {
    const { c, calls } = watched();
    const cell = { ...testMatrix(out).cells[0]!, workloads: ['decode-8k', 'sustained'] };
    const matrix = matrixOf({
      passes: 2,
      order: 'interleaved',
      cells: [
        { ...cell, ctx: 8192 },
        { ...cell, ctx: 9216 },
      ],
    });
    const run = async () => (await runMatrix(matrix, c, options)).map((s) => s.status);
    expect(await run()).toEqual(['valid', 'valid', 'valid', 'valid']);
    // The cache phase runs once per workload.
    expect(calls).toEqual([8192, 8192, 9216, 9216, 8192, 8192, 9216, 9216]);
    const rows = await readRecords(out);
    const counts = new Map<string, number>();
    for (const r of rows) {
      const key = `${r.configuration!.id} ${r.workload.name}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect([...counts.values()]).toEqual([2, 2, 2, 2]);

    // Lose one row of the second cell: only that workload runs again, in the second pass.
    const last = rows.find((r) => r.workload.name === 'sustained' && r.command.includes('9216'))!;
    await rm(join(out, `${last.id}.json`));
    calls.length = 0;
    expect(await run()).toEqual(['resumed', 'resumed', 'resumed', 'valid']);
    expect(calls).toEqual([9216]);
    const known = new Set(rows.map((r) => r.id));
    const added = (await readRecords(out)).filter((r) => !known.has(r.id));
    expect(added.map((r) => r.workload.name)).toEqual(['sustained']);
    expect(added[0]!.configuration!.id).toBe(last.configuration!.id);
  },
  TIMEOUT_MS,
);

it(
  'the A/A pair is the first two passes of its cell',
  async () => {
    const { c, calls } = watched();
    const matrix = matrixOf({ passes: 3, order: 'interleaved', aa: true });
    matrix.cells = matrix.cells.slice(0, 2);
    // A constant clock step per call keeps the A/A spread at zero.
    const rows = await runMatrix(matrix, c, options);
    expect(calls).toEqual([2048, 2048, 3072, 3072, 2048, 3072]);
    expect(rows.map((s) => [s.index, s.pass, s.status])).toEqual([
      [0, 1, 'valid'],
      [1, 1, 'valid'],
      [1, 2, 'valid'],
      [0, 3, 'valid'],
      [1, 3, 'valid'],
    ]);
    expect(await readRecords(out)).toHaveLength(6);
  },
  TIMEOUT_MS,
);

it(
  'AC3: a cell over its limit is stopped and leaves no engine and no ballast',
  async () => {
    const { c, calls } = watched();
    const pids: number[] = [];
    const limits: number[] = [];
    let expire = () => {};
    const summaries = await runMatrix(
      matrixOf({ maxCellMinutes: 45 }),
      {
        ...c,
        cache: async (context) => {
          const prepared = await c.cache(context);
          if (calls.length !== 2 || prepared.status !== 'done') return prepared;
          // A second FakeEngine stands for the ballast process.
          const session = await c.openEngine(context.flags.recipe);
          const ballast = await session.launch({ model: context.modelPath, ctx: 2048 });
          pids.push(ballast.pid);
          return { status: 'done', report: { ...prepared.report, release: ballast.stop } };
        },
        sampler: (pid, sampling) => {
          if (calls.length === 2 && pids.length === 1) {
            pids.push(pid);
            expect(pids.map(pidIsAlive)).toEqual([true, true]);
            expire();
          }
          return c.sampler(pid, sampling);
        },
      },
      {
        ...options,
        startTimer: (ms, onEnd) => {
          limits.push(ms);
          expire = onEnd;
          return () => {
            expire = () => {};
          };
        },
      },
    );
    expect(limits).toEqual([2_700_000, 2_700_000, 2_700_000]);
    expect(pids).toHaveLength(2);
    expect(pids.map(pidIsAlive)).toEqual([false, false]);
    expect(summaries.map((s) => s.status)).toEqual(['valid', 'error', 'valid']);
    expect(summaries[1]!.error).toContain('stopped after 45 minutes');
    expect(summaries.every((s) => s.elapsedMs > 0)).toBe(true);
    expect((await log()).at(-1)).toMatchObject({ index: 1, message: summaries[1]!.error });
    expect(existsSync(c.lockPath)).toBe(false);
    // The bench ended this engine, so it is no engine failure either.
    expect(existsSync(join(out, 'failures'))).toBe(false);
    // The bench is alive to report it, so this is no crash.
    expect(entries().every((e) => e.endedAt !== undefined)).toBe(true);
  },
  TIMEOUT_MS,
);

/** Leaves the directory as a Mac that went down while cell 2 ran. */
async function crashInCellTwo(): Promise<void> {
  const saved = join(out, 'saved-journal');
  const { c } = watched(async (ctx) => {
    if (ctx !== 3072) return;
    // The entry is on the disk before the cell starts, and it is open.
    expect(entries().at(-1)).toMatchObject({ index: 1, pass: 1 });
    expect(entries().at(-1)!.endedAt).toBeUndefined();
    await copyFile(matrixJournalPath(out), saved);
    throw new Error('the Mac went down');
  });
  const rows = await runMatrix(testMatrix(out), c, { ...options, only: [1, 2] });
  expect(rows.map((s) => s.status)).toEqual(['valid', 'error']);
  await copyFile(saved, matrixJournalPath(out));
}

it(
  'AC4: an open journal entry skips its cell and says so; retryCrashed runs it',
  async () => {
    await crashInCellTwo();
    const { c, calls } = watched();
    const rows = await runMatrix(testMatrix(out), c, options);
    expect(rows.map((s) => s.status)).toEqual(['resumed', 'crashed', 'valid']);
    expect(rows[1]).toMatchObject({ index: 1, attempts: 0 });
    expect(rows[1]!.error).toContain('--retry-crashed');
    expect((await log()).at(-1)).toMatchObject({ index: 1, message: rows[1]!.error });
    expect(calls).toEqual([4096]);

    // The entry stays open until the cell runs, also when the cell moves in the file.
    const moved = matrixOf({ cells: [...testMatrix(out).cells].reverse().slice(1) });
    expect((await runMatrix(moved, c, options)).map((s) => s.status)).toEqual([
      'crashed',
      'resumed',
    ]);

    const retried = await runMatrix(testMatrix(out), c, { ...options, retryCrashed: true });
    expect(retried.map((s) => s.status)).toEqual(['resumed', 'valid', 'resumed']);
    expect(calls).toEqual([4096, 3072]);
    const after = await runMatrix(testMatrix(out), c, options);
    expect(after.map((s) => s.status)).toEqual(['resumed', 'resumed', 'resumed']);
  },
  TIMEOUT_MS,
);

it(
  'A/A moves to the first cell that did not stop an earlier run',
  async () => {
    await crashInCellTwo();
    const { c, calls } = watched();
    const rows = await runMatrix(matrixOf({ aa: true }), c, { ...options, from: 2 });
    expect(calls).toEqual([4096, 4096]);
    expect(rows.map((s) => [s.index, s.status])).toEqual([
      [2, 'valid'],
      [1, 'crashed'],
    ]);
  },
  TIMEOUT_MS,
);

it(
  'AC5: runs and previews the selected cells only',
  async () => {
    const { c, calls } = watched();
    const matrix = testMatrix(out);
    const only = await runMatrix(matrix, c, { ...options, only: [3, 1] });
    expect(only.map((s) => s.index)).toEqual([0, 2]);
    const from = await runMatrix(matrix, c, { ...options, from: 2 });
    expect(from.map((s) => [s.index, s.status])).toEqual([
      [1, 'valid'],
      [2, 'resumed'],
    ]);
    expect(calls).toEqual([2048, 4096, 3072]);
    await expect(runMatrix(matrix, c, { ...options, only: [4] })).rejects.toThrow(
      'cell 4 does not exist',
    );
    const preview = await previewMatrix(matrix, c, { only: [2] });
    expect(preview.cells).toEqual([1]);
    expect(preview.plans).toHaveLength(1);
    // The journal lies apart from the rows, so a report of the directory still works.
    expect(await reportInputs([out])).toHaveLength(3);
  },
  TIMEOUT_MS,
);

it(
  'refuses a journal it cannot read',
  async () => {
    const { c } = watched();
    await runMatrix(matrixOf({ order: 'file' }), c, { ...options, only: [1] });
    await writeFile(matrixJournalPath(out), '{"entries":');
    await expect(runMatrix(testMatrix(out), c, options)).rejects.toThrow('matrix-journal.json');
    expect(existsSync(c.lockPath)).toBe(false);
  },
  TIMEOUT_MS,
);

it('checks the matrix keys strictly', () => {
  const { cells } = testMatrix(out);
  const parse = (change: object) => matrixSchema.safeParse({ out, cells, ...change });
  expect(parse({}).data).toMatchObject({ passes: 1, order: 'file' });
  expect(parse({ passes: 2, order: 'shuffled', seed: 0, maxCellMinutes: 0.5 }).success).toBe(true);
  for (const bad of [
    { passes: 0 },
    { passes: 1.5 },
    { order: 'random' },
    { seed: -1 },
    { seed: 2 ** 32 },
    { maxCellMinutes: 0 },
    { maxCellMinutes: 1e9 },
    { maxMinutes: 5 },
  ])
    expect(parse(bad).success, JSON.stringify(bad)).toBe(false);
});
