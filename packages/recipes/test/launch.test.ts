import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Recipe } from '@memfit/contracts';
import { launchRecipe, loadRecipe, probeVersion } from '../src/index.ts';
import { FIXTURES, freePort, isAlive } from './helpers.ts';

// AC3 uses this package's own fixture server (test/fixtures/health-server.mjs), launched as a
// real child process through a fixture recipe, not packages/engine-fake.
const fixture = (): Promise<Recipe> => loadRecipe(join(FIXTURES, 'fake-health.json'));

function withLaunch(recipe: Recipe, argv: string[], timeoutMs?: number): Recipe {
  return {
    ...recipe,
    launch: { ...recipe.launch, argv },
    health: { ...recipe.health, timeoutMs: timeoutMs ?? recipe.health.timeoutMs },
  };
}

async function waitUntilGone(pid: number): Promise<boolean> {
  for (let i = 0; i < 50 && isAlive(pid); i += 1) await new Promise((r) => setTimeout(r, 20));
  return !isAlive(pid);
}

describe('launchRecipe (AC3)', () => {
  it('waits through 503 until healthy, then stops cleanly', async () => {
    const port = await freePort();
    const engine = await launchRecipe(
      await fixture(),
      { model: 'none', port, ctx: 4096 },
      {
        cwd: FIXTURES,
      },
    );
    try {
      expect(engine.url).toBe(`http://127.0.0.1:${port}`);
      expect(isAlive(engine.pid)).toBe(true);
      expect((await fetch(`${engine.url}/health`)).status).toBe(200);
      const stats = (await (await fetch(`${engine.url}/fixture/stats`)).json()) as {
        notReadyAnswers: number;
      };
      expect(stats.notReadyAnswers).toBeGreaterThan(0);
    } finally {
      await engine.stop();
    }
    expect(await waitUntilGone(engine.pid)).toBe(true);
    await expect(fetch(`${engine.url}/health`)).rejects.toThrow();
    await engine.stop(); // idempotent
  });

  it('stops the engine and rejects when health is not reached in time', async () => {
    const port = await freePort();
    const recipe = withLaunch(
      await fixture(),
      ['node', 'health-server.mjs', '--port', '${port}', '--never-ready'],
      600,
    );
    await expect(
      launchRecipe(recipe, { model: 'none', port, ctx: 1 }, { cwd: FIXTURES }),
    ).rejects.toThrow(/not healthy within 600 ms \(last: HTTP 503\)/);
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });

  it('rejects when the engine exits before it is healthy', async () => {
    const recipe = withLaunch(await fixture(), ['node', 'health-server.mjs', '--exit-code', '3']);
    await expect(
      launchRecipe(recipe, { model: 'none', port: await freePort(), ctx: 1 }, { cwd: FIXTURES }),
    ).rejects.toThrow(/exited before it was healthy \(exit code 3\)[\s\S]*exiting early/);
  });

  it('rejects when the binary does not exist', async () => {
    const recipe = withLaunch(await fixture(), ['memfit-no-such-engine-binary']);
    await expect(
      launchRecipe(recipe, { model: 'none', port: await freePort(), ctx: 1 }),
    ).rejects.toThrow(/cannot start memfit-no-such-engine-binary/);
  });

  it('stops the engine and rejects when aborted', async () => {
    const port = await freePort();
    const recipe = withLaunch(await fixture(), [
      'node',
      'health-server.mjs',
      '--port',
      '${port}',
      '--never-ready',
    ]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);
    await expect(
      launchRecipe(
        recipe,
        { model: 'none', port, ctx: 1 },
        { cwd: FIXTURES, signal: controller.signal },
      ),
    ).rejects.toThrow(/launch aborted/);
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });
});

describe('probeVersion', () => {
  it('applies the pattern to the probe output', async () => {
    expect(await probeVersion(await fixture(), { cwd: FIXTURES })).toBe('9.8.7');
  });

  it('gives null for a missing binary', async () => {
    const recipe = await fixture();
    const missing = {
      ...recipe,
      versionProbe: { ...recipe.versionProbe, argv: ['memfit-no-such-binary'] },
    };
    await expect(probeVersion(missing)).resolves.toBeNull();
  });

  it('gives null when the output does not match', async () => {
    const recipe = await fixture();
    const other = {
      ...recipe,
      versionProbe: { argv: ['node', '--version'], pattern: 'nope (\\d+)' },
    };
    await expect(probeVersion(other)).resolves.toBeNull();
  });
});
