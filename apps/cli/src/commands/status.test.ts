import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT } from '../command.ts';
import { STATUS_USAGE, runStatus, type Status } from './status.ts';

const LOADED = (loadavg()[0] ?? 0) > availableParallelism();
const within = (ms: number): number => (LOADED ? ms * 6 : ms);

/** Above any PID macOS gives out. */
const DEAD_PID = 999_999;

describe('memfit status', { timeout: within(60_000) }, () => {
  let home: string;
  let base: string;
  let keychain: number | null;
  let processes: { pid: number; command: string }[];

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-status-'));
    base = join(home, '.memfit');
    keychain = 44;
    processes = [];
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
    const code = await runStatus(
      args,
      { stdout: (text) => (out += text), stderr: (text) => (err += text) },
      {
        home,
        listProcesses: () => Promise.resolve(processes),
        security: () => Promise.resolve({ code: keychain, stdout: '' }),
      },
    );
    return { code, out, err };
  }

  async function json(): Promise<Status> {
    const { code, out, err } = await run('--json');
    expect({ code, err }).toEqual({ code: EXIT.ok, err: '' });
    return JSON.parse(out) as Status;
  }

  /** Every path under `dir` with its size and the time of its last change. */
  async function snapshot(dir: string): Promise<string[]> {
    const names = (await readdir(dir, { recursive: true })).sort();
    return Promise.all(
      names.map(async (name) => {
        const { size, mtimeMs } = await stat(join(dir, name));
        return `${name} ${size} ${mtimeMs}`;
      }),
    );
  }

  const lockBy = (pid: number) =>
    put('bench.lock', JSON.stringify({ pid, startedAt: new Date().toISOString() }));

  it('shows a held lock, an orphan and a partial download, and changes nothing', async () => {
    await lockBy(process.pid);
    const orphan = await put(`run/ballast-${DEAD_PID}-0.gguf`, 'orphan');
    const inUse = await put(`run/ballast-${process.pid}-0.gguf`, 'used');
    const partial = await put('models/.partial/tiny-q4--tiny.gguf.part', 'half');
    processes = [{ pid: 4242, command: `llama-server -m ${orphan} --port 1` }];
    const before = await snapshot(home);

    const { lock, ballast, downloads } = await json();
    expect(lock).toMatchObject({ state: 'held', holder: { pid: process.pid } });
    expect(ballast).toEqual(
      expect.arrayContaining([
        { path: orphan, bytes: 6, pids: [4242], orphaned: true },
        { path: inUse, bytes: 4, pids: [], orphaned: false },
      ]),
    );
    expect(downloads).toMatchObject([{ id: 'tiny-q4', path: partial, bytes: 4, pid: null }]);

    const { code, out } = await run();
    expect(code).toBe(EXIT.ok);
    expect(out).toContain(`Bench lock: held by PID ${process.pid}`);
    expect(out).toContain(`orphaned  ${orphan}`);
    expect(out).toContain('PID 4242');
    expect(out).toContain(`in use  ${inUse}`);
    expect(out).toMatch(/tiny-q4 {2}tiny\.gguf .*interrupted, 0 days old/);
    expect(await snapshot(home)).toEqual(before);
  });

  it('shows an empty home and does not create the directory', async () => {
    const { code, out } = await run();
    expect(code).toBe(EXIT.ok);
    expect(out).toContain(
      'Bench lock: free\nBallast: none\nDownloads: none\nGateway token: none\n',
    );
    expect(await readdir(home)).toEqual([]);
  });

  it('calls the lock of a dead process stale and leaves it', async () => {
    const path = await lockBy(DEAD_PID);
    expect((await json()).lock.state).toBe('stale');
    expect((await run()).out).toContain(`Bench lock: stale, its bench is gone (${path})`);
    expect((await stat(path)).isFile()).toBe(true);
  });

  it('counts the file of an imported model outside the store', async () => {
    const target = join(home, 'theirs.gguf');
    await writeFile(target, 'elsewhere');
    await put('models/own/own.gguf', 'own');
    await mkdir(join(base, 'models/linked'));
    await symlink(target, join(base, 'models/linked/theirs.gguf'));
    expect((await json()).store).toMatchObject({
      models: 2,
      bytes: 3,
      linked: 1,
      linkedBytes: 9,
      partialBytes: 0,
    });
  });

  it('says where the token is and never prints it', async () => {
    const secret = 'not-a-real-token';
    const path = await put('gateway-token', secret);
    keychain = 0;
    const { out } = await run();
    expect(out).toContain(`Gateway token: in the Keychain and in ${path}\n`);
    expect(out + (await run('--json')).out).not.toContain(secret);
    keychain = null;
    expect((await run()).out).toContain('the Keychain could not be asked');
  });

  it('reports what it cannot read with exit 1', async () => {
    await put('bench.lock/file', '');
    const { code, err } = await run();
    expect(code).toBe(EXIT.failure);
    expect(err).toMatch(/^memfit status: .*EISDIR/);
  });

  it('prints its usage and refuses unknown arguments', async () => {
    expect(await run('--help')).toEqual({ code: EXIT.ok, out: STATUS_USAGE, err: '' });
    expect((await run('--nope')).code).toBe(EXIT.usage);
    expect((await run('extra')).code).toBe(EXIT.usage);
  });
});
