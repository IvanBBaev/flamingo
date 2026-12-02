import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireBenchLock,
  BenchLockBusyError,
  defaultLockPath,
  LOCK_WRITE_GRACE_MS,
  parseLockHolder,
  pidIsAlive,
} from './index.ts';

let dir = '';
let n = 0;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-lock-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A fresh lock path per test, in a directory that does not exist yet. */
function lockPath(): string {
  n += 1;
  return join(dir, `case-${n}`, '.memfit', 'bench.lock');
}

/** The PID of a process that has already exited. */
async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  const pid = child.pid;
  await new Promise((resolve) => child.on('close', resolve));
  if (pid === undefined) throw new Error('no pid');
  return pid;
}

describe('bench.lock', () => {
  it('lives in <home>/.memfit/bench.lock', () => {
    expect(defaultLockPath('/h')).toBe(join('/h', '.memfit', 'bench.lock'));
  });

  it('writes the holder PID and start time and removes the file on release', async () => {
    const path = lockPath();
    const exitListeners = process.listenerCount('exit');
    const lock = await acquireBenchLock({ path, now: () => new Date('2026-12-02T10:00:00Z') });
    expect(lock.holder).toEqual({ pid: process.pid, startedAt: '2026-12-02T10:00:00.000Z' });
    expect(parseLockHolder(await readFile(path, 'utf8'))).toEqual(lock.holder);
    expect(process.listenerCount('exit')).toBe(exitListeners + 1);
    await lock.release();
    await lock.release();
    await expect(readFile(path, 'utf8')).rejects.toThrow(/ENOENT/);
    expect(process.listenerCount('exit')).toBe(exitListeners);
  });

  it('refuses a second holder while the first is alive', async () => {
    const path = lockPath();
    const lock = await acquireBenchLock({ path, releaseOnSignals: false });
    const error = await acquireBenchLock({ path, pid: 1 }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BenchLockBusyError);
    expect((error as BenchLockBusyError).holder?.pid).toBe(process.pid);
    expect((error as BenchLockBusyError).message).toContain(`PID ${process.pid}`);
    await lock.release();
  });

  it('with wait, polls until the holder releases, and warns once', async () => {
    const path = lockPath();
    const first = await acquireBenchLock({ path, releaseOnSignals: false });
    const warnings: string[] = [];
    const second = acquireBenchLock({
      path,
      pid: 1,
      wait: true,
      pollMs: 10,
      onWarning: (message) => warnings.push(message),
      releaseOnSignals: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    await first.release();
    const lock = await second;
    expect(lock.holder.pid).toBe(1);
    expect(warnings).toEqual([expect.stringContaining(`held by PID ${process.pid}`)]);
    await lock.release();
  });

  it('stops waiting when the signal aborts', async () => {
    const path = lockPath();
    const first = await acquireBenchLock({ path, releaseOnSignals: false });
    const controller = new AbortController();
    const waiting = acquireBenchLock({
      path,
      pid: 1,
      wait: true,
      pollMs: 10,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(new Error('stop waiting')), 30);
    await expect(waiting).rejects.toThrow('stop waiting');
    await first.release();
  });

  it('AC2: takes over a stale lock left by a dead PID, with a warning', async () => {
    const path = lockPath();
    const pid = await deadPid();
    expect(pidIsAlive(pid)).toBe(false);
    // A holder that died without releasing: its file stays behind.
    await acquireBenchLock({ path, pid, releaseOnSignals: false });
    const warnings: string[] = [];
    const lock = await acquireBenchLock({
      path,
      onWarning: (message) => warnings.push(message),
      releaseOnSignals: false,
    });
    expect(lock.holder.pid).toBe(process.pid);
    expect(parseLockHolder(await readFile(path, 'utf8'))?.pid).toBe(process.pid);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`took over a stale bench lock from a dead PID ${pid}`);
    await lock.release();
  });

  it('treats a fresh unreadable lock as being written and an old one as stale', async () => {
    const path = lockPath();
    const first = await acquireBenchLock({ path, releaseOnSignals: false });
    await writeFile(path, '{"pid":');
    const busy = await acquireBenchLock({ path }).catch((caught: unknown) => caught);
    expect(busy).toBeInstanceOf(BenchLockBusyError);
    expect((busy as BenchLockBusyError).holder).toBeNull();

    const old = (Date.now() - LOCK_WRITE_GRACE_MS - 5000) / 1000;
    await utimes(path, old, old);
    const warnings: string[] = [];
    const lock = await acquireBenchLock({
      path,
      onWarning: (message) => warnings.push(message),
      releaseOnSignals: false,
    });
    expect(warnings).toEqual([expect.stringContaining('an unreadable lock file')]);
    await lock.release();
    await first.release();
  });

  it('release leaves a lock that is no longer ours', async () => {
    const path = lockPath();
    const lock = await acquireBenchLock({ path, releaseOnSignals: false });
    const other = JSON.stringify({ pid: 1, startedAt: 'later' });
    await writeFile(path, other);
    await lock.release();
    expect(await readFile(path, 'utf8')).toBe(other);
  });

  it('a holder ended by SIGTERM removes its lock and still dies of the signal', async () => {
    const path = lockPath();
    const moduleUrl = new URL('./index.ts', import.meta.url).href;
    const script = [
      `const { acquireBenchLock } = await import(${JSON.stringify(moduleUrl)});`,
      `await acquireBenchLock({ path: ${JSON.stringify(path)} });`,
      "process.stdout.write('locked\\n');",
      'setInterval(() => undefined, 1000);',
    ].join('\n');
    const child = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    await new Promise<void>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', () => reject(new Error('the holder exited early')));
      child.stdout.setEncoding('utf8').on('data', (text: string) => {
        if (text.includes('locked')) resolve();
      });
    });
    expect(parseLockHolder(await readFile(path, 'utf8'))?.pid).toBe(child.pid);
    const ended = new Promise<NodeJS.Signals | null>((resolve) =>
      child.on('exit', (_code, signal) => resolve(signal)),
    );
    child.kill('SIGTERM');
    expect(await ended).toBe('SIGTERM');
    await expect(readFile(path, 'utf8')).rejects.toThrow(/ENOENT/);
  }, 20_000);

  it('parses only complete holders', () => {
    expect(parseLockHolder('{"pid":12,"startedAt":"t"}')).toEqual({ pid: 12, startedAt: 't' });
    for (const text of ['', '{', 'null', '[]', '{"pid":0,"startedAt":"t"}', '{"pid":12}']) {
      expect(parseLockHolder(text)).toBeNull();
    }
    expect(pidIsAlive(process.pid)).toBe(true);
  });
});
