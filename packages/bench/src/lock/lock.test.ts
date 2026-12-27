import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireBenchLock,
  BenchLockBusyError,
  defaultLockPath,
  LOCK_WRITE_GRACE_MS,
  parseElapsed,
  parseLockHolder,
  pidIsAlive,
  psProcessName,
  psProcessStart,
  START_TIME_SLACK_MS,
} from './index.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
/** A named test limit, wider when the host has more runnable work than cores. */
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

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

  it('names the holder: pid, program and start time (P0-62)', async () => {
    const path = lockPath();
    const first = await acquireBenchLock({
      path,
      now: () => new Date('2026-12-02T10:00:00Z'),
      bootTime: () => null,
      releaseOnSignals: false,
    });
    const asked: number[] = [];
    const processName = async (pid: number) => {
      asked.push(pid);
      return 'node';
    };
    const other = { path, pid: 1, bootTime: () => null, processStart: async () => null };
    const error = await acquireBenchLock({ ...other, processName }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BenchLockBusyError);
    expect((error as BenchLockBusyError).command).toBe('node');
    expect((error as BenchLockBusyError).message).toBe(
      `another bench is running (PID ${process.pid} (node) since 2026-12-02T10:00:00.000Z, ` +
        `${path}); use --wait to wait for it`,
    );

    const warnings: string[] = [];
    const controller = new AbortController();
    const waiting = acquireBenchLock({
      ...other,
      processName,
      wait: true,
      pollMs: 10,
      signal: controller.signal,
      onWarning: (message) => {
        warnings.push(message);
        controller.abort(new Error('seen'));
      },
    });
    await expect(waiting).rejects.toThrow('seen');
    expect(warnings).toEqual([
      `waiting for the bench lock held by PID ${process.pid} (node) since 2026-12-02T10:00:00.000Z`,
    ]);
    expect(asked).toEqual([process.pid, process.pid]);

    const unnamed = await acquireBenchLock({ ...other, processName: async () => null }).catch(
      (e: unknown) => e,
    );
    expect((unnamed as Error).message).toContain(`(PID ${process.pid} since `);
    await first.release();
  });

  it('reads only the program name of the holder from ps (P0-62)', async () => {
    const calls: string[][] = [];
    const answer = (stdout: string) => async (file: string, args: readonly string[]) => {
      calls.push([file, ...args]);
      return { status: 'ok' as const, stdout, detail: '' };
    };
    expect(await psProcessName(42, answer('/Users/someone/.tools/bin/node\n'))).toBe('node');
    expect(calls).toEqual([['/bin/ps', '-o', 'comm=', '-p', '42']]);
    expect(await psProcessName(42, answer('no\u001b[31mde\n'))).toBe('no[31mde');
    expect(await psProcessName(42, answer('\n'))).toBeNull();
    const missing = async () => ({ status: 'failed' as const, stdout: '', detail: 'gone' });
    expect(await psProcessName(42, missing)).toBeNull();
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

  it(
    'a holder ended by SIGTERM removes its lock and still dies of the signal',
    async () => {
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
    },
    within(20_000),
  );

  it('parses only complete holders', () => {
    expect(parseLockHolder('{"pid":12,"startedAt":"t"}')).toEqual({ pid: 12, startedAt: 't' });
    for (const text of ['', '{', 'null', '[]', '{"pid":0,"startedAt":"t"}', '{"pid":12}']) {
      expect(parseLockHolder(text)).toBeNull();
    }
    expect(pidIsAlive(process.pid)).toBe(true);
  });

  describe('P0-31: stale holders beyond a dead PID', () => {
    const recorded = '2026-12-23T10:00:00.000Z';
    const at = Date.parse(recorded);

    /** A lock file left by `pid` that took the lock at `recorded`. */
    async function leftBy(pid: number): Promise<string> {
      const path = lockPath();
      await acquireBenchLock({ path, pid, now: () => new Date(recorded), releaseOnSignals: false });
      return path;
    }

    async function attempt(
      path: string,
      options: {
        bootTime?: () => number | null;
        processStart?: (pid: number) => Promise<number | null>;
      },
    ) {
      const warnings: string[] = [];
      const result = await acquireBenchLock({
        path,
        pid: 1,
        isAlive: () => true,
        onWarning: (message) => warnings.push(message),
        releaseOnSignals: false,
        ...options,
      }).catch((caught: unknown) => caught);
      return { result, warnings };
    }

    it('AC1: a start recorded before the last boot is taken over', async () => {
      const path = await leftBy(777);
      const { result, warnings } = await attempt(path, {
        bootTime: () => at + 60_000,
        processStart: async () => at - 1000,
      });
      expect(result).not.toBeInstanceOf(Error);
      expect(warnings).toEqual([
        expect.stringContaining('PID 777 recorded before the last boot (since 2026-12-23T10:00:00'),
      ]);
      await (result as Awaited<ReturnType<typeof acquireBenchLock>>).release();
    });

    it('AC1: a live PID whose process started after the recorded start is taken over', async () => {
      const path = await leftBy(777);
      const { result, warnings } = await attempt(path, {
        bootTime: () => at - 3_600_000,
        processStart: async () => at + START_TIME_SLACK_MS + 1000,
      });
      expect(result).not.toBeInstanceOf(Error);
      expect(warnings).toEqual([
        expect.stringContaining('a reused PID 777 (since 2026-12-23T10:00:00.000Z)'),
      ]);
      await (result as Awaited<ReturnType<typeof acquireBenchLock>>).release();
    });

    it('AC1: a live PID with a matching start stays busy', async () => {
      const path = await leftBy(777);
      for (const start of [at - 5000, at, at + START_TIME_SLACK_MS]) {
        const { result } = await attempt(path, {
          bootTime: () => at - 3_600_000,
          processStart: async () => start,
        });
        expect(result).toBeInstanceOf(BenchLockBusyError);
        expect((result as BenchLockBusyError).holder?.pid).toBe(777);
      }
    });

    it('AC1: an unknown process start time stays busy', async () => {
      const path = await leftBy(777);
      const { result } = await attempt(path, {
        bootTime: () => null,
        processStart: async () => null,
      });
      expect(result).toBeInstanceOf(BenchLockBusyError);
    });

    it('reads the process start from ps -o etime', async () => {
      const calls: string[][] = [];
      const run = async (file: string, args: readonly string[]) => {
        calls.push([file, ...args]);
        return { status: 'ok' as const, stdout: '  1-02:03:04\n', detail: '' };
      };
      expect(await psProcessStart(42, run, () => 100_000_000)).toBe(
        100_000_000 - (86_400 + 2 * 3600 + 3 * 60 + 4) * 1000,
      );
      expect(calls).toEqual([['/bin/ps', '-o', 'etime=', '-p', '42']]);
      const missing = async () => ({ status: 'failed' as const, stdout: '', detail: 'gone' });
      expect(await psProcessStart(42, missing)).toBeNull();
      expect(parseElapsed('05:06')).toBe(306);
      expect(parseElapsed('01:05:06')).toBe(3906);
      expect(parseElapsed('')).toBeNull();
      expect(parseElapsed('abc')).toBeNull();
    });

    it('the real process start of this process precedes now', async () => {
      const start = await psProcessStart(process.pid);
      expect(start).not.toBeNull();
      expect(start as number).toBeLessThanOrEqual(Date.now());
    });
  });
});
