import { availableParallelism, loadavg } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Recipe } from '@memfit/contracts';
import { createEngineGuard, launchRecipe, loadRecipe, probeVersion } from '../src/index.ts';
import { fakeGuardHost, FIXTURES, freePort, isAlive } from './helpers.ts';

// AC3 uses this package's own fixture server (test/fixtures/health-server.mjs), launched as a
// real child process through a fixture recipe, not packages/engine-fake.
const fixture = (): Promise<Recipe> => loadRecipe(join(FIXTURES, 'fake-health.json'));

// A host whose load is above its core count can need seconds to start the fixture server, so
// the health budget of the timeout test is wider there and the server still answers 503 before
// the budget ends. On a quiet host the budget stays 600 ms.
const loaded = (loadavg()[0] ?? 0) > availableParallelism();
const SHORT_HEALTH_MS = loaded ? 10_000 : 600;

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
    let spawned: number | undefined;
    const engine = await launchRecipe(
      await fixture(),
      { model: 'none', port, ctx: 4096 },
      {
        cwd: FIXTURES,
        onSpawn: (pid) => {
          spawned = pid;
        },
      },
    );
    try {
      expect(spawned).toBe(engine.pid);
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

  // The fixture server may still not listen within the budget, so the last answer is a refused
  // connection instead of the HTTP 503 this test pins; two retries absorb that.
  it('stops the engine and rejects when health is not reached in time', { retry: 2 }, async () => {
    const port = await freePort();
    const recipe = withLaunch(
      await fixture(),
      ['node', 'health-server.mjs', '--port', '${port}', '--never-ready'],
      SHORT_HEALTH_MS,
    );
    await expect(
      launchRecipe(recipe, { model: 'none', port, ctx: 1 }, { cwd: FIXTURES }),
    ).rejects.toThrow(`not healthy within ${SHORT_HEALTH_MS} ms (last: HTTP 503)`);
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

/** A guard host that really signals process groups, and only records a signal to itself. */
const realGroupKills = () =>
  fakeGuardHost({
    onKill: (pid, signal) => {
      if (pid < 0) process.kill(pid, signal);
    },
  });

describe('launchRecipe under the engine guard', () => {
  it('a healthy engine does not outlive an interrupted process', async () => {
    const host = realGroupKills();
    const guard = createEngineGuard(host);
    const engine = await launchRecipe(
      await fixture(),
      { model: 'none', port: await freePort(), ctx: 4096 },
      { cwd: FIXTURES, guard },
    );
    try {
      expect(guard.size).toBe(1);
      host.emit('SIGINT');
      expect(await waitUntilGone(engine.pid)).toBe(true);
      expect(host.kills).toEqual([
        [-engine.pid, 'SIGKILL'],
        [host.pid, 'SIGINT'],
      ]);
    } finally {
      await engine.stop();
    }
    expect(guard.size).toBe(0);
  });

  it('an engine that is still starting does not outlive an interrupted process', async () => {
    const host = realGroupKills();
    const guard = createEngineGuard(host);
    const port = await freePort();
    const recipe = withLaunch(await fixture(), [
      'node',
      'health-server.mjs',
      '--port',
      '${port}',
      '--never-ready',
    ]);
    setTimeout(() => host.emit('SIGTERM'), 300);
    await expect(
      launchRecipe(recipe, { model: 'none', port, ctx: 1 }, { cwd: FIXTURES, guard }),
    ).rejects.toThrow(/exited before it was healthy \(signal SIGKILL\)/);
    expect(host.kills.at(-1)).toEqual([host.pid, 'SIGTERM']);
    expect(guard.size).toBe(0);
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });

  it('stops guarding once the engine is stopped', async () => {
    const host = realGroupKills();
    const guard = createEngineGuard(host);
    const engine = await launchRecipe(
      await fixture(),
      { model: 'none', port: await freePort(), ctx: 4096 },
      { cwd: FIXTURES, guard },
    );
    await engine.stop();
    expect(guard.size).toBe(0);
    expect(host.counts()).toEqual([0, 0, 0]);
    host.emit('exit');
    expect(host.kills).toEqual([]);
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
