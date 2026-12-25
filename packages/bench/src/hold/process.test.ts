import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { pidIsAlive } from '../lock/index.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/hold-process.ts', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** Starts the fixture and resolves once its cap is held by a running child. */
async function startHold() {
  const dir = await mkdtemp(join(tmpdir(), 'memfit-hold-'));
  const lockPath = join(dir, 'bench.lock');
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', FIXTURE, FAKE_ENGINE_RECIPE, REPO_ROOT, lockPath],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const text = { out: '', err: '' };
  let ballastPid: number | undefined;
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (text.err += chunk));
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    if (ballastPid !== undefined && pidIsAlive(ballastPid)) process.kill(-ballastPid, 'SIGKILL');
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise<void>((resolve, reject) => {
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      text.out += chunk;
      const line = text.out.split('\n').find((l) => l.startsWith('{') && l.endsWith('}'));
      if (line !== undefined) ballastPid = (JSON.parse(line) as { pid: number }).pid;
      if (text.out.includes('held\n')) resolve();
    });
    void ended.then(() => reject(new Error(`fixture exited early: ${text.err}`)));
  });
  if (ballastPid === undefined) throw new Error('no ballast PID');
  return { child, ended, text, lockPath, runDir: join(dir, 'run'), ballastPid };
}

describe('hold in a real process', () => {
  it.concurrent.each(['SIGINT', 'SIGHUP'] as const)(
    'AC5: leaves no child, filler or lock after %s',
    async (signal) => {
      const hold = await startHold();
      expect(pidIsAlive(hold.ballastPid)).toBe(true);
      expect(await readdir(hold.runDir)).toHaveLength(1);
      expect(existsSync(hold.lockPath)).toBe(true);

      hold.child.kill(signal);
      expect(await hold.ended, hold.text.err).toEqual({ code: 0, signal: null });
      expect(hold.text.out).toMatch(/released\n$/);
      expect(pidIsAlive(hold.ballastPid)).toBe(false);
      expect(await readdir(hold.runDir)).toEqual([]);
      expect(existsSync(hold.lockPath)).toBe(false);
    },
    60_000,
  );
});
