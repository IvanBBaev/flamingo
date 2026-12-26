import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { FAKE_ENGINE_RECIPE } from '@memfit/engine-fake';
import { pidIsAlive } from '../lock/index.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/hold-process.ts', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

type Hold = Awaited<ReturnType<typeof startHold>>;

/** Rejects instead of waiting for ever, so that the teardown always runs. */
async function within<T>(work: Promise<T>, what: string, ms = 40_000): Promise<T> {
  const timer = new AbortController();
  const late = delay(ms, undefined, { signal: timer.signal }).then(() => {
    throw new Error(`${what}: not within ${ms} ms`);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    timer.abort();
    late.catch(() => undefined);
  }
}

/** Every process that names `dir`: the holder, its ballast (`--model`) and its command. */
async function processesOf(dir: string): Promise<{ pid: number; command: string }[]> {
  const { stdout } = await promisify(execFile)('/bin/ps', ['-Aww', '-o', 'pid=,command='], {
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout
    .split('\n')
    .filter((line) => line.includes(dir))
    .map((line) => ({ pid: Number.parseInt(line, 10), command: line.trim() }));
}

function startHold(dir: string, command: readonly string[]) {
  const lockPath = join(dir, 'bench.lock');
  const child = spawn(
    process.execPath,
    [
      '--disable-warning=ExperimentalWarning',
      FIXTURE,
      FAKE_ENGINE_RECIPE,
      REPO_ROOT,
      lockPath,
      ...command,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const text = { out: '', err: '' };
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (text.err += chunk));
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (text.out += chunk));
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  /** Resolves once the output has the line. */
  const line = (wanted: string): Promise<void> =>
    within(
      new Promise((resolve, reject) => {
        const look = (): void => {
          if (text.out.split('\n').includes(wanted)) resolve();
        };
        child.stdout.on('data', look);
        void ended.then(() => reject(new Error(`ended before "${wanted}": ${text.err}`)));
        look();
      }),
      `line "${wanted}"`,
    );
  const ballastPid = (): number => {
    const json = text.out.split('\n').find((l) => l.startsWith('{') && l.endsWith('}'));
    if (json === undefined) throw new Error('no ballast PID');
    return (JSON.parse(json) as { pid: number }).pid;
  };
  return {
    child,
    text,
    line,
    ballastPid,
    ended: () => within(ended, 'end of the hold'),
    lockPath,
    runDir: join(dir, 'run'),
  };
}

/**
 * Runs `body` with a hold of its own and fails when the hold leaves a process behind. The holder
 * is asked to end first: a SIGKILL would orphan its ballast, which runs in its own group.
 */
async function withHold(
  command: (dir: string) => readonly string[],
  body: (hold: Hold, dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'memfit-hold-'));
  const hold = startHold(dir, command(dir));
  let failure: unknown;
  try {
    await within(hold.line('held'), 'the cap');
    await body(hold, dir);
  } catch (error) {
    failure = error;
  }
  if (hold.child.exitCode === null && hold.child.signalCode === null) {
    hold.child.kill('SIGTERM');
    await within(hold.ended(), 'teardown', 10_000).catch(() => undefined);
  }
  const left = await processesOf(dir);
  // The directory is this test's own, so everything that names it is too.
  for (const { pid } of left) if (pidIsAlive(pid)) process.kill(pid, 'SIGKILL');
  await rm(dir, { recursive: true, force: true });
  if (left.length > 0) {
    const list = left.map((entry) => entry.command).join('\n');
    throw new Error(`the hold left processes behind:\n${list}`, { cause: failure });
  }
  if (failure !== undefined) throw failure as Error;
}

async function expectNothingLeft(hold: Hold): Promise<void> {
  expect(pidIsAlive(hold.ballastPid())).toBe(false);
  expect(await readdir(hold.runDir)).toEqual([]);
  expect(existsSync(hold.lockPath)).toBe(false);
}

const none = (): readonly string[] => [];
/** A command that names the test's directory, so that `processesOf` finds it. */
const script = (source: string) => (dir: string) => [process.execPath, '-e', source, dir];

// No retry, also on a loaded host: a retry that passes would hide a process left behind.
describe('hold in a real process', { retry: 0, timeout: 120_000 }, () => {
  it.each(['SIGINT', 'SIGHUP'] as const)(
    'P0-37 AC5: leaves no child, filler or lock after %s',
    async (signal) => {
      await withHold(none, async (hold) => {
        expect(pidIsAlive(hold.ballastPid())).toBe(true);
        expect(await readdir(hold.runDir)).toHaveLength(1);
        expect(existsSync(hold.lockPath)).toBe(true);

        hold.child.kill(signal);
        expect(await hold.ended(), hold.text.err).toEqual({ code: 0, signal: null });
        expect(hold.text.out).toMatch(/released\n$/);
        await expectNothingLeft(hold);
      });
    },
  );

  it('AC3: keeps the cap while the command handles SIGINT, then leaves nothing', async () => {
    const source = `
      const { existsSync } = require('node:fs');
      process.on('SIGINT', () => {
        console.log('command got SIGINT');
        setInterval(() => existsSync(process.argv[1] + '/go') && process.exit(3), 20);
      });
      setInterval(() => undefined, 1000);
      console.log('command runs');`;
    await withHold(script(source), async (hold, dir) => {
      await hold.line('command runs');
      hold.child.kill('SIGINT');
      await hold.line('command got SIGINT');
      expect(pidIsAlive(hold.ballastPid())).toBe(true);
      expect(await readdir(hold.runDir)).toHaveLength(1);
      expect(existsSync(hold.lockPath)).toBe(true);

      await writeFile(join(dir, 'go'), '');
      expect(await hold.ended(), hold.text.err).toEqual({ code: 3, signal: null });
      await expectNothingLeft(hold);
    });
  });

  it('AC1: exits with a command status above 128', async () => {
    await withHold(script('process.exit(200)'), async (hold) => {
      expect(await hold.ended(), hold.text.err).toEqual({ code: 200, signal: null });
      await expectNothingLeft(hold);
    });
  });

  it('AC2: ends the command and exits 1 when the ballast dies', async () => {
    const source = "setInterval(() => undefined, 1000); console.log('command runs')";
    await withHold(script(source), async (hold) => {
      await hold.line('command runs');
      process.kill(-hold.ballastPid(), 'SIGKILL');
      expect(await hold.ended()).toEqual({ code: 1, signal: null });
      expect(hold.text.err).toContain('the ballast was lost: its process ended');
      await expectNothingLeft(hold);
    });
  });
});
