import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Recipe } from '@memfit/contracts';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { pidIsAlive } from '../lock/index.ts';
import { matrixFakes } from './fixtures/matrix.ts';
import { dryRun } from './dry-run.ts';
import { runBench, type BenchCollaborators, type BenchFlags } from './index.ts';

// Several engine starts in one test; wider on a loaded host, as in runner.test.ts.
const TIMEOUT_MS = (loadavg()[0] ?? 0) > availableParallelism() ? 180_000 : 30_000;

let dir = '';
let model = '';
let runs = 0;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-guards-'));
  model = join(dir, 'dummy-Q4_K_M.gguf');
  await writeFile(model, 'not a real model');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The FakeEngine recipe with extra launch flags: a real child process with a real exit. */
async function recipeWith(name: string, extra: string[]): Promise<string> {
  const recipe = JSON.parse(await readFile(FAKE_ENGINE_RECIPE, 'utf8')) as Recipe;
  const argv = [...recipe.launch.argv, ...extra];
  const path = join(dir, 'recipes', name, 'fake-engine.json');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ ...recipe, launch: { ...recipe.launch, argv } }));
  return path;
}

/** One run in its own directory; `pids` are the engines it started. */
function setup(overrides: Partial<BenchCollaborators> = {}) {
  const out = join(dir, `run-${++runs}`);
  const pids: number[] = [];
  const warnings: string[] = [];
  const fakes = matrixFakes(out);
  const c: BenchCollaborators = {
    ...fakes,
    home: dir,
    warn: (message) => void warnings.push(message),
    ...overrides,
    sampler: (pid, options) => {
      pids.push(pid);
      return (overrides.sampler ?? fakes.sampler)(pid, options);
    },
  };
  const flags = (extra: Partial<BenchFlags> = {}): BenchFlags => ({
    recipe: FAKE_ENGINE_RECIPE,
    model,
    ctx: 32768,
    reps: 1,
    parity: false,
    out,
    workloads: ['sustained'],
    ...extra,
  });
  const bench = (extra: Partial<BenchFlags> = {}) =>
    runBench({ flags: flags(extra), command: ['memfit', 'bench'] }, c);
  return { out, c, pids, warnings, flags, bench };
}

describe('engine output and jetsam (P0-60)', () => {
  it(
    'AC6: the document of a dead engine carries its stderr without the home directory',
    async () => {
      const text = `fake-engine: cannot map ${join(dir, 'm.gguf')}`;
      for (const when of [
        ['--die-launch-ms', '20'],
        ['--die-after-tokens', '20'],
      ]) {
        const { bench, pids } = setup();
        const recipe = await recipeWith('stderr', [
          ...when,
          ...['--die-with', '3', '--die-stderr', text],
        ]);
        const { failures } = await bench({ recipe });
        expect(failures[0]?.document.stderrTail).toContain('fake-engine: cannot map ~/m.gguf');
        expect(JSON.stringify(failures[0]?.document)).not.toContain(dir);
        expect(pids.map(pidIsAlive)).toEqual([false]);
      }
    },
    TIMEOUT_MS,
  );

  it(
    'a jetsam report that names the engine sets the exit class',
    async () => {
      const jetsamReason = vi.fn(async () => 'vm-pageshortage');
      const { bench, pids } = setup({ jetsamReason });
      const before = Date.now();
      const recipe = await recipeWith('jetsam', [
        ...['--die-after-tokens', '20', '--die-with', 'SIGKILL'],
      ]);
      const { failures } = await bench({ recipe });
      expect(failures[0]?.document).toMatchObject({
        exit: { class: 'killed-by-jetsam', reason: 'vm-pageshortage' },
        reasons: [
          'engine ended in measure: killed by the system for memory (jetsam: vm-pageshortage)',
        ],
      });
      expect(jetsamReason).toHaveBeenCalledExactlyOnceWith(pids[0], expect.any(Number));
      expect(jetsamReason.mock.calls[0]?.at(1)).toBeGreaterThanOrEqual(before);
    },
    TIMEOUT_MS,
  );

  it(
    'an engine that exits by itself is never looked up',
    async () => {
      const jetsamReason = vi.fn(async () => 'vm-pageshortage');
      const { bench } = setup({ jetsamReason });
      const recipe = await recipeWith('no-jetsam', ['--die-launch-ms', '20', '--die-with', '3']);
      const { failures } = await bench({ recipe });
      expect(failures[0]?.document.exit).toEqual({ class: 'exit-code', code: 3 });
      expect(jetsamReason).not.toHaveBeenCalled();
    },
    TIMEOUT_MS,
  );
});

describe('--cap-mib without ${capMib} in the recipe (P0-60)', () => {
  const reason = '--cap-mib 4096 has no effect: recipe fake-engine does not use ${capMib}';

  it(
    'AC5: the run warns and the dry run fails its pre-flight',
    async () => {
      const { bench, c, warnings, flags } = setup();
      const { records } = await bench({ capMib: 4096 });
      expect(records).toHaveLength(1);
      expect(warnings).toEqual([reason]);
      const plan = await dryRun(flags({ capMib: 4096 }), c);
      expect(plan).toMatchObject({ status: 'INVALID' });
      expect(plan.reasons).toContain(reason);
    },
    TIMEOUT_MS,
  );

  it(
    'a recipe that passes the cap on, and a run without --cap-mib, say nothing',
    async () => {
      const { c, flags } = setup();
      const recipe = await recipeWith('capped', ['--seed', '${capMib}']);
      const plans = [await dryRun(flags({ capMib: 4096, recipe }), c), await dryRun(flags(), c)];
      expect(plans.flatMap((plan) => plan.reasons).filter((r) => r.includes('cap-mib'))).toEqual(
        [],
      );
      expect((await c.openEngine(recipe)).usesCapMib).toBe(true);
    },
    TIMEOUT_MS,
  );
});
