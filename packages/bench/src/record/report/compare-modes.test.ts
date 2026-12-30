import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BenchFailure, BenchRecord } from '@memfit/contracts';
import { FAKE_ENGINE_BIN, FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { assertComparable, type Comparison } from '../../phases/validity/index.ts';
import { matrixFakes } from '../../runner/fixtures/matrix.ts';
import { openRecipeEngine, runBench, type BenchCollaborators } from '../../runner/index.ts';
import { buildFailure, buildRecord } from '../index.ts';
import {
  compareMarkdown,
  compareRecords,
  makeReport,
  readReportInputs,
  reportMarkdown,
} from '../report.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);
const GIB = 2 ** 30;
const REPO_ROOT = resolve(dirname(FAKE_ENGINE_BIN), '..', '..');
/** The FakeEngine's speed depends on the load of the host; only the pairing is under test. */
const ANY_SPEED = 1e9;

let dir = '';
/** Runs of two FakeEngine recipes on one file, and of the first recipe on another file. */
let engineA: BenchRecord;
let engineB: BenchRecord;
let otherQuant: BenchRecord;
let otherBoth: BenchRecord;
/** The second recipe on the first file, dead in the workload. */
let dead: BenchFailure;

type RecipeFile = { id: string; launch: { argv: string[] } };

/** The FakeEngine under another recipe id; the file name has to match the id. */
async function recipe(id: string, folder: string, extra: string[] = []): Promise<string> {
  const file = JSON.parse(await readFile(FAKE_ENGINE_RECIPE, 'utf8')) as RecipeFile;
  file.id = id;
  file.launch.argv.push(...extra);
  const path = join(dir, folder, `${id}.json`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(file));
  return path;
}

/** One workload under a fake 8 GiB cap, on a real FakeEngine process. */
async function bench(name: string, recipePath: string, model: string) {
  const out = join(dir, name);
  const c: BenchCollaborators = {
    ...matrixFakes(out),
    home: dir,
    warn: () => undefined,
    // The version probe has a limit of its own; on a loaded host it can give `unknown`.
    openEngine: async (path) => ({
      ...(await openRecipeEngine(path, { cwd: REPO_ROOT })),
      version: '0.0.0',
    }),
    cache: async (context) => ({
      status: 'done',
      report: {
        cache: { state: context.cacheState, residencyBeforePct: null, method: 'none' },
        enforcement: {
          mode: 'enforced',
          capBytes: 8 * GIB,
          ballastBytes: GIB,
          wiredVerified: true,
        },
        release: async () => undefined,
      },
    }),
  };
  const flags = {
    recipe: recipePath,
    model,
    ctx: 32768,
    reps: 2,
    parity: false,
    out,
    enforcedGb: 8,
    workloads: ['sustained' as const],
  };
  const { records } = await runBench({ flags, command: ['memfit', 'bench'] }, c);
  return { out, record: records[0] };
}

/** The record as if the loaded host had let it pass; validity is not under test. */
const valid = (r: BenchRecord | undefined) =>
  buildRecord({ ...r!, validity: { ...r!.validity, status: 'valid', reasons: [] } });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-compare-modes-'));
  const q4 = join(dir, 'dummy-Q4_K_M.gguf');
  const q8 = join(dir, 'dummy-Q8_0.gguf');
  await writeFile(q4, 'not a real model');
  await writeFile(q8, 'not a real model either');
  const a = await recipe('fake-engine', 'recipes');
  const b = await recipe('fake-other', 'recipes');
  const dying = await recipe('fake-other', 'dying', ['--die-after-tokens', '20']);
  engineA = valid((await bench('a', a, q4)).record);
  engineB = valid((await bench('b', b, q4)).record);
  otherQuant = valid((await bench('a-q8', a, q8)).record);
  otherBoth = valid((await bench('b-q8', b, q8)).record);
  const { out } = await bench('dead', dying, q4);
  dead = (await readReportInputs([out])).failures[0]!;
}, within(60_000));
afterAll(() => rm(dir, { recursive: true, force: true }));

const compare = (a: BenchRecord, b: BenchRecord, mode: Comparison) =>
  compareRecords([a], [b], ANY_SPEED, mode, ANY_SPEED);

describe('comparison across engines and quantisations (P0-57)', () => {
  it('AC1: two recipes on one model compare in cross-engine and not in strict', () => {
    const result = compare(engineA, engineB, 'cross-engine');
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]).toMatchObject({
      failed: [],
      sides: { before: { recipe: 'fake-engine' }, after: { recipe: 'fake-other' } },
    });
    expect(result.pass).toBe(true);
    expect(compareMarkdown(result)).toMatch(/fake-engine \S+ \w+ \| fake-other /);

    const strict = compare(engineA, engineB, 'strict');
    expect(strict.pass).toBe(false);
    expect(strict.pairs.map((p) => p.failed)).toEqual([['unpaired'], ['unpaired']]);
    expect(strict.pairs[0]).not.toHaveProperty('sides');
    expect(() => assertComparable(engineA, engineB, 'compare')).toThrow(/differ in recipe/);
  });

  it('AC2: two model files compare in cross-quant; a third difference is refused', () => {
    const result = compare(engineA, otherQuant, 'cross-quant');
    expect(result.pairs).toHaveLength(1);
    expect(result.pass).toBe(true);
    const text = compareMarkdown(result);
    expect(text).toContain('dummy-Q4_K_M.gguf (');
    expect(text).toContain('dummy-Q8_0.gguf (');
    // The dummy files have no metadata that could show they are of one model.
    expect(text).toContain('cannot show that the files are of one model');

    for (const mode of ['cross-engine', 'cross-quant'] as const) {
      const refused = compare(engineA, otherBoth, mode);
      expect(refused.pass).toBe(false);
      expect(refused.pairs.map((p) => p.failed)).toEqual([['unpaired'], ['unpaired']]);
      expect(() => assertComparable(engineA, otherBoth, 'compare', mode)).toThrow(/differ in/);
    }
  });

  it('AC3: a failure document is a report row, and fails its pair', () => {
    const report = makeReport([engineA], false, { failures: [dead] });
    expect(report.runs).toHaveLength(1);
    expect(report.didNotFit).toMatchObject([
      { recipe: 'fake-other', workload: 'sustained', phase: dead.phase, exit: dead.exit },
    ]);
    const text = reportMarkdown(report);
    expect(text).toContain('## Did not fit');
    expect(text).toContain(`| ${dead.phase} | ${dead.exit.class}: `);

    for (const [left, right, sides] of [
      [[engineA], [], { before: undefined, after: [dead] }],
      [[], [engineA], { before: [dead], after: undefined }],
    ] as const) {
      const result = compareRecords(left, right, ANY_SPEED, 'cross-engine', ANY_SPEED, sides);
      expect(result.pairs).toHaveLength(1);
      expect(result.pairs[0]).toMatchObject({ failed: ['unpaired'], pass: false });
      expect(result.pass).toBe(false);
      expect(result.pairs[0]!.didNotFit).toMatchObject({
        before: sides.before ? { recipe: 'fake-other' } : null,
        after: sides.after ? { recipe: 'fake-other' } : null,
      });
      const pairText = compareMarkdown(result);
      expect(pairText).toContain(`did not fit (${dead.phase}, ${dead.exit.class}`);
      expect(pairText).toContain('| FAIL | did not fit |');
    }
  });

  it('a failure fails a comparison whose measured rows all pass', () => {
    // The dying recipe has one more flag, so its digest differs: here the build that also ran.
    const again = buildFailure({ ...dead, configuration: engineB.configuration! });
    const result = compareRecords([engineA], [engineB], ANY_SPEED, 'cross-engine', ANY_SPEED, {
      after: [again],
    });
    expect(result.pairs.map((p) => p.failed)).toEqual([[], ['unpaired']]);
    expect(result.pairs[1]!.didNotFit?.after).toMatchObject({ recipe: 'fake-other' });
    expect(compareMarkdown(result)).toContain('| FAIL | did not fit, missing counterpart |');
    expect(result.pass).toBe(false);
  });

  it('two failures of one configuration are one failed pair', () => {
    const result = compareRecords([], [], ANY_SPEED, 'strict', ANY_SPEED, {
      before: [dead],
      after: [dead],
    });
    expect(result.pairs.map((p) => p.failed)).toEqual([['unpaired']]);
    expect(result.pass).toBe(false);
  });

  it('pairs an engine that ended before the cap was applied', () => {
    const early = buildFailure({
      ...dead,
      phase: 'sizing',
      enforcement: { mode: 'unenforced', freeBytes: GIB },
    });
    const result = compareRecords([engineA], [], ANY_SPEED, 'cross-engine', ANY_SPEED, {
      after: [early],
    });
    expect(result.pairs.map((p) => p.failed)).toEqual([['unpaired']]);
    expect(reportMarkdown(makeReport([], false, { failures: [early] }))).toContain(
      '8 GiB requested, not applied',
    );
  });

  it('refuses a side with two engines or two model files', () => {
    expect(() => compareRecords([engineA, engineB], [engineB], ANY_SPEED, 'cross-engine')).toThrow(
      /first side holds more than one engine build/,
    );
    expect(() =>
      compareRecords([engineA], [engineA, otherQuant], ANY_SPEED, 'cross-quant'),
    ).toThrow(/second side holds more than one model file/);
    // A dead engine is a subject of its side too.
    expect(() =>
      compareRecords([engineA], [engineB], ANY_SPEED, 'cross-engine', ANY_SPEED, {
        before: [dead],
      }),
    ).toThrow(/first side holds more than one engine build/);
  });

  it('filters failures by recipe and workload, and leaves them out of a status filter', () => {
    const count = (filter: object) =>
      makeReport([], false, { failures: [dead], filter }).didNotFit?.length ?? 0;
    expect(count({ recipe: 'fake-other', workload: 'sustained' })).toBe(1);
    expect(count({ recipe: 'fake-engine' })).toBe(0);
    expect(count({ workload: 'decode-8k' })).toBe(0);
    expect(count({ status: 'valid' })).toBe(0);
    expect(makeReport([engineA])).not.toHaveProperty('didNotFit');
  });

  it('does not use a damaged failure document, and names it', async () => {
    const out = join(dir, 'damaged');
    await mkdir(out);
    const path = join(out, 'f.json');
    await writeFile(path, JSON.stringify({ ...dead, phase: 'parity' }));
    const inputs = await readReportInputs([out]);
    expect(inputs.failures).toEqual([]);
    expect(inputs.unreadableFailures).toEqual([path]);
    expect(inputs.skipped).toEqual([{ path, kind: 'failure' }]);
  });
});

describe('rows rejected for a missed footprint peak (P0-47)', () => {
  it('shows both peaks and the sampling next to the verdict', () => {
    const missed = buildRecord({
      ...engineA,
      memory: {
        ...engineA.memory,
        kernelPeakBytes: 7 * GIB,
        sampledPeakBytes: 5 * GIB,
        treeChanges: 3,
      },
      validity: {
        ...engineA.validity,
        status: 'INVALID',
        reasons: ['footprint peak missed between samples: 7 GiB, 5 GiB'],
      },
    });
    const report = makeReport([missed]);
    expect(report.missedPeaks).toMatchObject([
      { differenceBytes: 2 * GIB, treeChanges: 3, hz: engineA.memory.hz },
    ]);
    const text = reportMarkdown(report);
    expect(text).toContain('## Footprint peak missed between samples');
    expect(text).toContain('false alarm');
    expect(makeReport([engineA])).not.toHaveProperty('missedPeaks');
  });
});
