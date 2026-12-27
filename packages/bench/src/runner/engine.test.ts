import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Recipe } from '@memfit/contracts';
import { FAKE_ENGINE_BIN, FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { loadRecipe } from '@memfit/recipes';
import { chatCompletion, getStatus, joinUrl } from '../client/index.ts';
import { freeLoopbackPort, openRecipeEngine, recordedArgv } from './engine.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
/** A named test limit, wider when the host has more runnable work than cores. */
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

/** The fixture names bin.mjs relative to the repository root. */
const REPO_ROOT = resolve(dirname(FAKE_ENGINE_BIN), '..', '..');

let dir: string;
let model: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-bench-engine-'));
  model = join(dir, 'dummy.gguf');
  await writeFile(model, 'dummy');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('recipe engine', () => {
  it('the FakeEngine fixture recipe passes the strict recipe schema', async () => {
    const recipe = await loadRecipe(FAKE_ENGINE_RECIPE);
    expect(recipe.id).toBe('fake-engine');
  });

  it('records the argv with ${port} left as a placeholder', async () => {
    const recipe: Recipe = await loadRecipe(FAKE_ENGINE_RECIPE);
    const argv = recordedArgv(recipe, { model: '/m.gguf', ctx: 4096, port: 4242 });
    expect(argv).toContain('${port}');
    expect(argv).not.toContain('4242');
    expect(argv).toContain('/m.gguf');
    expect(argv).toContain('4096');
  });

  it('picks a free loopback port', async () => {
    const port = await freeLoopbackPort();
    expect(port).toBeGreaterThan(0);
  });

  it(
    'probes, launches, serves and stops FakeEngine from the fixture recipe',
    async () => {
      const session = await openRecipeEngine(FAKE_ENGINE_RECIPE, { cwd: REPO_ROOT });
      expect(session).toMatchObject({
        recipeId: 'fake-engine',
        version: '0.0.0',
        versions: 'fixture',
        versionCheck: 'unchecked',
        basePath: '/v1',
        logprobs: true,
      });
      const engine = await session.launch({ model, ctx: 4096 });
      try {
        expect(engine.pid).toBeGreaterThan(0);
        expect(engine.argv).toContain('${port}');
        expect(await getStatus(joinUrl(engine.baseUrl, '/health'))).toBe(200);
        const result = await chatCompletion(joinUrl(engine.baseUrl, session.basePath), {
          prompt: 'one two three',
          maxTokens: 4,
        });
        expect(result.completionTokens).toBe(4);
      } finally {
        await engine.stop();
      }
      expect(await getStatus(joinUrl(engine.baseUrl, '/health'))).toBe(0);
    },
    within(30_000),
  );
});

describe('recipe engine version check (P0-30)', () => {
  it(
    'checks the probed FakeEngine version against the recipe range',
    async () => {
      const fixture = await loadRecipe(FAKE_ENGINE_RECIPE);
      for (const [versions, answer] of [
        ['>=0.0.0 <0.1.0', 'in-range'],
        ['>=1.0.0', 'out-of-range'],
      ] as const) {
        const path = join(dir, 'fake-engine.json');
        await writeFile(path, JSON.stringify({ ...fixture, versions }));
        const session = await openRecipeEngine(path, { cwd: REPO_ROOT });
        expect(session).toMatchObject({ version: '0.0.0', versions, versionCheck: answer });
      }
    },
    within(30_000),
  );
});

describe('how a launch ended (P0-60)', () => {
  it(
    'takes the exit from the typed error, whatever the engine wrote',
    async () => {
      const recipe = await loadRecipe(FAKE_ENGINE_RECIPE);
      const text = 'fake-engine: not healthy within 5 ms (last: signal SIGKILL)';
      const argv = [
        ...recipe.launch.argv,
        ...['--die-launch-ms', '1', '--die-with', '7', '--die-stderr', text],
      ];
      const path = join(dir, 'fake-engine.json');
      await writeFile(path, JSON.stringify({ ...recipe, launch: { ...recipe.launch, argv } }));
      const session = await openRecipeEngine(path, { cwd: REPO_ROOT });
      await expect(session.launch({ model: join(dir, 'm.gguf'), ctx: 4096 })).rejects.toMatchObject(
        {
          name: 'EngineDeathError',
          exit: { class: 'exit-code', code: 7 },
        },
      );
    },
    within(30_000),
  );

  it('subscribes to no diagnostics channel in the runner', async () => {
    const files = (await readdir(import.meta.dirname)).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
    );
    expect(files).toContain('engine.ts');
    for (const name of files) {
      const source = await readFile(join(import.meta.dirname, name), 'utf8');
      expect(source, name).not.toContain('diagnostics_channel');
    }
  });
});
