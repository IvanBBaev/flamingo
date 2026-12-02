import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';

const FIXTURE = fileURLToPath(new URL('./fixtures/sigint-ballast.ts', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function gone(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!alive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return !alive(pid);
}

/**
 * Runs the fixture in its own Node process, waits until its ballast child runs, sends SIGINT
 * and reports how the fixture ended.
 */
async function interrupt(mode: 'placed' | 'placing') {
  const runDir = await mkdtemp(join(tmpdir(), 'memfit-sigint-'));
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', FIXTURE, mode, FAKE_ENGINE_RECIPE, REPO_ROOT, runDir],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  const ballast: { pid?: number } = {};
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    if (ballast.pid !== undefined && alive(ballast.pid)) process.kill(-ballast.pid, 'SIGKILL');
    await rm(runDir, { recursive: true, force: true });
  });

  const started = await new Promise<{ pid: number; filler: string }>((resolve, reject) => {
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      const line = stdout.split('\n').find((l) => l.startsWith('{'));
      if (line !== undefined) resolve(JSON.parse(line) as { pid: number; filler: string });
    });
    void exit.then(() => reject(new Error(`fixture exited early: ${stderr}`)));
  });
  ballast.pid = started.pid;
  expect(alive(started.pid)).toBe(true);
  expect(await readdir(runDir)).toEqual([started.filler.slice(runDir.length + 1)]);
  if (mode === 'placed') {
    // Let the placement finish: the run is now "measuring" with the ballast in place.
    await new Promise<void>((resolve) => {
      const check = (): void => {
        if (stderr.includes('placed: enforced')) resolve();
        else setTimeout(check, 25);
      };
      check();
    });
  }

  child.kill('SIGINT');
  const ended = await exit;
  return { ended, started, runDir, stderr };
}

describe('ballast on SIGINT', () => {
  it('AC3: leaves no child process and no filler file once the ballast is placed', async () => {
    const { ended, started, runDir, stderr } = await interrupt('placed');
    expect(ended, stderr).toEqual({ code: null, signal: 'SIGINT' });
    expect(await gone(started.pid, 5_000)).toBe(true);
    expect(await readdir(runDir)).toEqual([]);
  }, 60_000);

  it('AC3: leaves no child process and no filler file while the ballast is being wired', async () => {
    const { ended, started, runDir, stderr } = await interrupt('placing');
    expect(ended, stderr).toEqual({ code: null, signal: 'SIGINT' });
    expect(stderr).toMatch(/placement ended: Error: interrupted by SIGINT/);
    expect(await gone(started.pid, 5_000)).toBe(true);
    expect(await readdir(runDir)).toEqual([]);
  }, 60_000);
});
