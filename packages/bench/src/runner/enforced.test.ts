import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import type { CachePhase } from '../phases/cache/index.ts';
import { matrixFakes, testMatrix } from './fixtures/matrix.ts';
import { EnforcementRequiredError, runBench, type BenchCollaborators } from './index.ts';
import { matrixSchema, runMatrix } from './matrix.ts';

const WHY = 'enforcement: 1 GB requested, not applied: the ballast could not be wired';
let out = '';
beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'memfit-enforced-'));
});
afterEach(async () => {
  await rm(out, { recursive: true, force: true });
});

/** The answer of the cache phase; `released` counts how often its ballast was let go. */
function cacheWith(applied: boolean) {
  const state = { calls: 0, released: 0 };
  const cache: CachePhase = (context) => {
    state.calls++;
    return Promise.resolve({
      status: 'done',
      report: {
        cache: { state: context.cacheState, residencyBeforePct: null, method: 'none' },
        enforcement: applied
          ? { mode: 'enforced', capBytes: 2 ** 30, ballastBytes: 1, wiredVerified: true }
          : { mode: 'unenforced', freeBytes: 1 },
        ...(applied ? {} : { reasons: [WHY] }),
        release: () => {
          state.released++;
          return Promise.resolve();
        },
      },
    });
  };
  return { cache, state };
}

/** Counts the engine starts; every start is refused, so no process ever runs. */
function engines(c: BenchCollaborators) {
  const state = { launches: 0 };
  const openEngine: BenchCollaborators['openEngine'] = async (recipe) => ({
    ...(await c.openEngine(recipe)),
    launch: () => {
      state.launches++;
      return Promise.reject(new Error('launch reached'));
    },
  });
  return { openEngine, state };
}

const flags = (workload: 'sustained' | 'ttft-warm-16k', requireEnforced = true) => ({
  recipe: FAKE_ENGINE_RECIPE,
  model: FAKE_ENGINE_RECIPE,
  ctx: 32768,
  reps: 1,
  parity: false,
  out,
  workloads: [workload],
  enforcedGb: 1,
  ...(requireEnforced ? { requireEnforced } : {}),
});

it('AC1: starts no engine, neither for sizing nor for measuring, without the cap', async () => {
  for (const workload of ['sustained', 'ttft-warm-16k'] as const) {
    const c = matrixFakes(out);
    const { openEngine, state } = engines(c);
    const { cache, state: placed } = cacheWith(false);
    await expect(
      runBench({ flags: flags(workload), command: ['memfit'] }, { ...c, openEngine, cache }),
    ).rejects.toThrow(
      new EnforcementRequiredError(`--require-enforced: no engine started. ${WHY}`),
    );
    expect(state.launches).toBe(0);
    expect(placed).toEqual({ calls: 1, released: 1 });
  }
});

it('starts the engine when the cap is in force, or when it is not required', async () => {
  for (const [applied, required] of [
    [true, true],
    [false, false],
  ] as const) {
    const c = matrixFakes(out);
    const { openEngine, state } = engines(c);
    const { cache, state: placed } = cacheWith(applied);
    await expect(
      runBench(
        { flags: flags('sustained', required), command: ['memfit'] },
        { ...c, openEngine, cache },
      ),
    ).rejects.toThrow('launch reached');
    expect(state.launches).toBe(1);
    expect(placed).toEqual({ calls: 1, released: 1 });
  }
});

it('AC1: a matrix cell without its required cap is INVALID and says why', async () => {
  const base = testMatrix(out);
  const [cell] = base.cells;
  const matrix = matrixSchema.parse({
    ...base,
    cells: [{ ...cell, enforcedGb: 1, requireEnforced: true }],
  });
  const c = matrixFakes(out);
  const { openEngine, state } = engines(c);
  const summary = await runMatrix(
    matrix,
    { ...c, openEngine, cache: cacheWith(false).cache },
    { keepAwake: () => () => undefined },
  );
  expect(summary.map((entry) => entry.status)).toEqual(['INVALID']);
  expect(summary[0]?.error).toContain(WHY);
  expect(state.launches).toBe(0);
});

it('refuses requireEnforced without enforcedGb in a matrix', () => {
  const base = testMatrix(out);
  const cells = [{ ...base.cells[0], requireEnforced: true }];
  expect(() => matrixSchema.parse({ ...base, cells })).toThrow('requireEnforced needs enforcedGb');
});
