import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { sweepOrphanedBallast } from '@memfit/bench';
import { MAX_PARTIAL_AGE_MS } from '@memfit/models';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT } from '../command.ts';
import { CLEAN_USAGE, runClean } from './clean.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

/** Above any PID macOS gives out. */
const DEAD_PID = 999_999;

describe('memfit clean', { timeout: within(60_000) }, () => {
  let home: string;
  let base: string;
  /** The fake Keychain: whether it holds the token, or `null` when it cannot be asked. */
  let inKeychain: boolean | null;
  /** The fake process table; `kill` removes an entry unless it is stubborn. */
  let processes: { pid: number; command: string }[];
  let stubborn: boolean;
  let answer: string | null;
  let questions: string[];
  let whileAsked: () => Promise<unknown>;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-clean-'));
    base = join(home, '.memfit');
    inKeychain = false;
    processes = [];
    stubborn = false;
    answer = null;
    questions = [];
    whileAsked = () => Promise.resolve();
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  async function put(path: string, text: string): Promise<string> {
    const full = join(base, path);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, text);
    return full;
  }

  async function run(...args: string[]) {
    let out = '';
    let err = '';
    const code = await runClean(
      args,
      { stdout: (text) => (out += text), stderr: (text) => (err += text) },
      {
        home,
        listProcesses: () => Promise.resolve(processes),
        security: ([command]) => {
          if (inKeychain === null) return Promise.resolve({ code: null, stdout: '' });
          const code = inKeychain ? 0 : 44;
          if (command?.startsWith('delete') === true) inKeychain = false;
          return Promise.resolve({ code, stdout: '' });
        },
        sweepBallast: (runDir, warn) =>
          sweepOrphanedBallast(runDir, {
            listFiles: async (dir) => {
              const names = existsSync(dir) ? await readdir(dir) : [];
              return names.map((name) => ({ name, bytes: 0 }));
            },
            listProcesses: () => Promise.resolve(processes),
            kill: (pid) => {
              if (!stubborn) processes = processes.filter((process) => process.pid !== pid);
            },
            removeFile: (path) => rm(path),
            sleep: () => Promise.resolve(),
            now: () => 0,
            warn,
            ownPid: process.pid,
            graceMs: 0,
            killWaitMs: 0,
            pollMs: 0,
          }),
        ask: async (question) => {
          questions.push(question);
          await whileAsked();
          return answer;
        },
      },
    );
    return { code, out, err };
  }

  const tree = async (): Promise<string[]> => (await readdir(home, { recursive: true })).sort();
  const lockBy = (pid: number) =>
    put('bench.lock', JSON.stringify({ pid, startedAt: new Date().toISOString() }));

  /** An orphan with its process, a stale partial download, a fresh one and a model. */
  async function leftovers() {
    const orphan = await put(`run/ballast-${DEAD_PID}-0.gguf`, 'orphan');
    processes = [
      { pid: 4242, command: `llama-server -m ${orphan}` },
      { pid: 4243, command: 'llama-server -m /elsewhere/model.gguf' },
    ];
    const stale = await put('models/.partial/old--old.gguf.part', 'half');
    const past = new Date(Date.now() - MAX_PARTIAL_AGE_MS - 3_600_000);
    await utimes(stale, past, past);
    const fresh = await put('models/.partial/new--new.gguf.part', 'half');
    const model = await put('models/own/own.gguf', 'own');
    return { orphan, stale, fresh, model };
  }

  /** An imported model: a link in the store to a file of another tool. */
  async function importLink(): Promise<string> {
    const target = join(home, 'theirs.gguf');
    await writeFile(target, 'theirs');
    await mkdir(join(base, 'models/linked'), { recursive: true });
    await symlink(target, join(base, 'models/linked/theirs.gguf'));
    return target;
  }

  it('lists with --dry-run and removes nothing', async () => {
    const { orphan, stale } = await leftovers();
    const before = await tree();
    const { code, out, err } = await run('--dry-run');
    expect({ code, err }).toEqual({ code: EXIT.ok, err: '' });
    expect(out).toContain(`would remove orphaned ballast with its process, PID 4242: ${orphan} (`);
    expect(out).toContain(`would remove stale partial: ${stale} (`);
    expect(out).toContain('would remove 2 items, ');
    expect(await tree()).toEqual(before);
    expect(processes).toHaveLength(2);
  });

  it('removes the orphan and the stale partial and keeps the rest', async () => {
    const { orphan, stale, fresh, model } = await leftovers();
    const { code, out } = await run();
    expect(code).toBe(EXIT.ok);
    expect(out).toContain(`removed orphaned ballast with its process, PID 4242: ${orphan} (`);
    expect(out).toContain('removed 2 items, ');
    expect([orphan, stale, fresh, model].map((path) => existsSync(path))).toEqual([
      false,
      false,
      true,
      true,
    ]);
    expect(processes.map(({ pid }) => pid)).toEqual([4243]);
    expect(existsSync(join(base, 'bench.lock'))).toBe(false);
  });

  it.each([[[]], [['--dry-run']], [['--all', '--yes']], [['--all', '--dry-run']]])(
    'refuses under a live lock: %j',
    async (args) => {
      await leftovers();
      await lockBy(process.pid);
      inKeychain = true;
      const before = await tree();
      const { code, out, err } = await run(...args);
      expect({ code, out }).toEqual({ code: EXIT.usage, out: '' });
      expect(err).toContain(`a bench is running (PID ${process.pid}`);
      expect(await tree()).toEqual(before);
      expect(processes).toHaveLength(2);
      expect(inKeychain).toBe(true);
    },
  );

  it('takes over the lock of a dead bench', async () => {
    const { orphan } = await leftovers();
    const lock = await lockBy(DEAD_PID);
    expect((await run()).code).toBe(EXIT.ok);
    expect([orphan, lock].map((path) => existsSync(path))).toEqual([false, false]);
  });

  it('reports ballast whose process does not end, and still cleans the store', async () => {
    const { orphan, stale } = await leftovers();
    stubborn = true;
    const { code, out, err } = await run();
    expect(code).toBe(EXIT.failure);
    expect(err).toContain('PID 4242');
    expect(out).not.toContain(orphan);
    expect([orphan, stale].map((path) => existsSync(path))).toEqual([true, false]);
  });

  it('does not create the directory to clean it', async () => {
    expect(await run()).toEqual({ code: EXIT.ok, out: 'nothing to remove\n', err: '' });
    expect((await run('--all', '--yes')).out).toBe('nothing to remove\n');
    expect(await tree()).toEqual([]);
  });

  it.each([null, '', 'memfit', 'yes'])(
    '--all removes nothing when the answer is %j',
    async (typed) => {
      await leftovers();
      await put('gateway-token', 'not-a-real-token');
      inKeychain = true;
      answer = typed;
      const before = await tree();
      const { code, err } = await run('--all');
      expect(code).toBe(EXIT.usage);
      expect(questions).toEqual(['Type .memfit to remove it: ']);
      expect(err).toContain(`This removes:\n  ${base}\n`);
      expect(err).toContain('not confirmed, nothing was removed');
      expect(await tree()).toEqual(before);
      expect(inKeychain).toBe(true);
      expect(processes).toHaveLength(2);
    },
  );

  it('--all removes the directory and the token once the name is typed', async () => {
    await leftovers();
    inKeychain = true;
    answer = '.memfit';
    expect((await run('--all')).code).toBe(EXIT.ok);
    expect(await tree()).toEqual([]);
    expect(inKeychain).toBe(false);
  });

  it('--all --yes removes both and leaves the file of an imported model', async () => {
    await leftovers();
    const target = await importLink();
    await put('gateway-token', 'not-a-real-token');
    inKeychain = true;
    const { code, out, err } = await run('--all', '--yes');
    expect({ code, err }).toEqual({ code: EXIT.ok, err: '' });
    expect(out).toBe(`removed the gateway token from the Keychain\nremoved ${base}\n`);
    expect(questions).toEqual([]);
    expect(await tree()).toEqual(['theirs.gguf']);
    expect(await readFile(target, 'utf8')).toBe('theirs');
    expect(inKeychain).toBe(false);
    expect(processes.map(({ pid }) => pid)).toEqual([4243]);
  });

  it('--all removes a token that is only in the Keychain', async () => {
    inKeychain = true;
    expect((await run('--all', '--yes')).code).toBe(EXIT.ok);
    expect(inKeychain).toBe(false);
  });

  it('--all --dry-run lists and removes nothing', async () => {
    await leftovers();
    await importLink();
    inKeychain = true;
    const before = await tree();
    const { code, out } = await run('--all', '--dry-run');
    expect(code).toBe(EXIT.ok);
    expect(out).toContain(`would remove:\n  ${base}\n    1 downloaded models, `);
    expect(out).toContain('    1 links to imported models; their files stay\n');
    expect(out).toContain('  gateway token: in the Keychain\n');
    expect(await tree()).toEqual(before);
    expect(inKeychain).toBe(true);
  });

  it('--all refuses while a pull runs', async () => {
    await put('models/.partial/tiny--tiny.gguf.part', 'half');
    await put('models/.partial/tiny--tiny.gguf.part.lock', String(process.pid));
    const before = await tree();
    const { code, err } = await run('--all', '--yes');
    expect(code).toBe(EXIT.usage);
    expect(err).toContain(`a pull of tiny runs (PID ${process.pid})`);
    expect(await tree()).toEqual(before);
  });

  it('--all refuses when a pull starts while it asks', async () => {
    await put('models/own/own.gguf', 'own');
    inKeychain = true;
    answer = '.memfit';
    whileAsked = async () => {
      await put('models/.partial/tiny--tiny.gguf.part', 'half');
      await put('models/.partial/tiny--tiny.gguf.part.lock', String(process.pid));
    };
    expect((await run('--all')).code).toBe(EXIT.usage);
    expect(existsSync(join(base, 'models/own/own.gguf'))).toBe(true);
    expect(existsSync(join(base, 'bench.lock'))).toBe(false);
    expect(inKeychain).toBe(true);
  });

  it('--all refuses while the engine of a killed bench may still run', async () => {
    const note = await put(`run/engine-${process.pid}.json`, '{}');
    const { code, err } = await run('--all', '--yes');
    expect(code).toBe(EXIT.usage);
    expect(err).toContain(`PID ${process.pid} may be an engine`);
    expect(existsSync(note)).toBe(true);
  });

  it('--all keeps everything when a ballast process does not end', async () => {
    await leftovers();
    inKeychain = true;
    stubborn = true;
    const before = await tree();
    expect((await run('--all', '--yes')).code).toBe(EXIT.failure);
    expect(await tree()).toEqual(before);
    expect(inKeychain).toBe(true);
  });

  it('--all says when the Keychain could not be asked', async () => {
    await put('gateway-token', 'not-a-real-token');
    inKeychain = null;
    const { code, err } = await run('--all', '--yes');
    expect(code).toBe(EXIT.failure);
    expect(err).toContain('a gateway token may still be in it');
    expect(await tree()).toEqual([]);
  });

  it.each([[[]], [['--all', '--yes']]])('refuses a directory that is a link: %j', async (args) => {
    const real = join(home, 'real');
    await mkdir(join(real, 'run'), { recursive: true });
    await writeFile(join(real, 'run', `ballast-${DEAD_PID}-0.gguf`), 'orphan');
    await symlink(real, base);
    const before = await tree();
    const { code, err } = await run(...args);
    expect(code).toBe(EXIT.usage);
    expect(err).toContain('is not a directory');
    expect(await tree()).toEqual(before);
  });

  it('prints its usage and refuses wrong arguments', async () => {
    expect(await run('--help')).toEqual({ code: EXIT.ok, out: CLEAN_USAGE, err: '' });
    for (const args of [['--yes'], ['--all', '--yes', '--dry-run'], ['--nope'], ['extra']]) {
      expect((await run(...args)).code).toBe(EXIT.usage);
    }
  });
});
