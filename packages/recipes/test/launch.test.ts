import { availableParallelism, loadavg } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Recipe } from '@memfit/contracts';
import {
  FAKE_ENGINE_BIN,
  FAKE_ENGINE_NODE_ARGS,
  FAKE_ENGINE_RECIPE,
  fakeEngineArgs,
  type FakeEngineOptions,
} from '@memfit/engine-fake';
import {
  createEngineGuard,
  EngineExitError,
  launchRecipe,
  RecipeError,
  loadRecipe,
  probeVersion,
} from '../src/index.ts';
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

/** Stderr arrives after the request fails; the bound is wide for a loaded host. */
const POLL = { timeout: 20_000, interval: 20 };

async function waitUntilGone(pid: number): Promise<boolean> {
  for (let i = 0; i < 50 && isAlive(pid); i += 1) await new Promise((r) => setTimeout(r, 20));
  return !isAlive(pid);
}

describe('launchRecipe (AC3)', () => {
  it('waits through 503 until healthy, then stops cleanly', async () => {
    const port = await freePort();
    let spawned: number | undefined;
    // The first answer is a 503 however late the first probe comes on a loaded host.
    const recipe = await fixture();
    const engine = await launchRecipe(
      withLaunch(recipe, [...recipe.launch.argv, '--min-not-ready', '1']),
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

/** The FakeEngine recipe with other options; launched as a child process like a real engine. */
async function fakeEngine(options: FakeEngineOptions): Promise<Recipe> {
  return withLaunch(await loadRecipe(FAKE_ENGINE_RECIPE), [
    'node',
    ...FAKE_ENGINE_NODE_ARGS,
    FAKE_ENGINE_BIN,
    ...fakeEngineArgs(options),
    '--port',
    '${port}',
  ]);
}

const complete = (url: string): Promise<string> =>
  fetch(`${url}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], max_tokens: 8 }),
  }).then((response) => response.text());

describe('how the engine ended (P0-52)', () => {
  it.each([
    [7, { code: 7, signal: null }, 'exit code 7'],
    ['SIGKILL', { code: null, signal: 'SIGKILL' }, 'signal SIGKILL'],
  ] as const)('a death at launch with %s carries it as fields', async (dieWith, exit, how) => {
    const recipe = await fakeEngine({ dieLaunchMs: 0, dieWith, dieStderr: 'no Metal device' });
    const error: unknown = await launchRecipe(recipe, {
      model: 'none',
      port: await freePort(),
      ctx: 4096,
    }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(RecipeError);
    expect(error).toBeInstanceOf(EngineExitError);
    expect(error).toMatchObject({
      name: 'RecipeError',
      message:
        `fake-engine: engine exited before it was healthy (${how})\n` +
        '--- engine output (tail) ---\nno Metal device',
      exit,
      stderrTail: 'no Metal device\n',
    });
  });

  it('a death by signal in the middle of a run resolves exited', async () => {
    const recipe = await fakeEngine({ dieAfterTokens: 3, dieWith: 'SIGKILL' });
    const port = await freePort();
    const engine = await launchRecipe(recipe, { model: 'none', port, ctx: 4096 });
    try {
      await expect(complete(engine.url)).rejects.toThrow();
      expect(await engine.exited).toEqual({ code: null, signal: 'SIGKILL' });
    } finally {
      await engine.stop();
    }
  }, 60_000);

  it('stop() resolves exited too', async () => {
    const port = await freePort();
    const engine = await launchRecipe(
      await fixture(),
      { model: 'none', port, ctx: 1 },
      { cwd: FIXTURES },
    );
    await engine.stop();
    expect(await engine.exited).toEqual({ code: 0, signal: null });
  });
});

describe('stderrTail (P0-52 AC3)', () => {
  it('gives the last lines of an engine that dies in the middle of a run', async () => {
    const port = await freePort();
    const recipe = await fakeEngine({
      dieAfterTokens: 3,
      dieWith: 9,
      dieStderr: 'loading\nout of memory',
    });
    const engine = await launchRecipe(recipe, { model: 'none', port, ctx: 4096 });
    try {
      expect(engine.stderrTail()).toBe('');
      await expect(complete(engine.url)).rejects.toThrow();
      expect(await engine.exited).toEqual({ code: 9, signal: null });
      await expect.poll(engine.stderrTail, POLL).toBe('loading\nout of memory\n');
    } finally {
      await engine.stop();
    }
    expect(engine.stderrTail()).toBe('loading\nout of memory\n');
  }, 60_000);

  it('keeps 4 KiB of stderr only, and no broken character at the cut', async () => {
    const port = await freePort();
    const base = await fixture();
    const recipe = withLaunch(base, [...base.launch.argv, '--noise']);
    const engine = await launchRecipe(recipe, { model: 'none', port, ctx: 1 }, { cwd: FIXTURES });
    try {
      await expect.poll(engine.stderrTail, POLL).toMatch(/last line\.$/);
      const tail = engine.stderrTail();
      expect(tail).not.toMatch(/first line|stdout line|\ufffd/);
      // 4096 bytes less the 11 of "\nlast line." leave 4085: 2042 whole letters and half a one.
      expect(Buffer.byteLength(tail)).toBe(4_095);
    } finally {
      await engine.stop();
    }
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
