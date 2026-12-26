import { chmod, lstat, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createRunDir,
  DEFAULT_GATEWAY_CONFIG,
  findToken,
  loadGatewayConfig,
  loadOrCreateToken,
  removeToken,
  type SecurityRunner,
} from '../src/index.ts';
import { gatewayTo, onSocket, temporaryDir } from './helpers.ts';

const modeOf = async (path: string): Promise<number> => (await lstat(path)).mode & 0o777;

describe('run directory and socket', () => {
  it('makes a 0700 directory per run, whatever the umask', async () => {
    const root = join(await temporaryDir(), 'home', 'run');
    const [first, second] = [await createRunDir(root), await createRunDir(root)];
    expect(first.dir).not.toBe(second.dir);
    expect([await modeOf(root), await modeOf(first.dir)]).toEqual([0o700, 0o700]);
    await writeFile(first.socketPath, '');
    await first.remove();
    expect(await readdir(root)).toHaveLength(1);
  });

  it('refuses a root that is open to others, a symlink, or too long for a socket', async () => {
    const dir = await temporaryDir();
    const open = join(dir, 'open');
    await mkdir(open);
    await chmod(open, 0o755);
    await expect(createRunDir(open)).rejects.toMatchObject({
      code: 'unsafe-path',
      message: expect.stringContaining('0755'),
    });
    await mkdir(join(dir, 'real'), { mode: 0o700 });
    await symlink(join(dir, 'real'), join(dir, 'link'));
    await expect(createRunDir(join(dir, 'link'))).rejects.toMatchObject({
      code: 'unsafe-path',
    });
    const long = join(dir, 'x'.repeat(100));
    await expect(createRunDir(long)).rejects.toMatchObject({
      code: 'unsafe-path',
    });
    expect(await readdir(long)).toEqual([]);
  });

  it('narrows the socket to 0600 and refuses one in an open directory', async () => {
    const engine = await onSocket(createServer());
    await chmod(engine.path, 0o777);
    await gatewayTo(engine);
    expect(await modeOf(engine.path)).toBe(0o600);

    await chmod(join(engine.path, '..'), 0o750);
    await expect(gatewayTo(engine)).rejects.toMatchObject({
      code: 'unsafe-path',
    });
  });

  it('refuses a path that is not a socket and accepts an engine that starts later', async () => {
    const { socketPath } = await createRunDir(join(await temporaryDir(), 'run'));
    await gatewayTo({ kind: 'unix', path: socketPath });
    await writeFile(socketPath, '');
    await expect(gatewayTo({ kind: 'unix', path: socketPath })).rejects.toMatchObject({
      code: 'unsafe-path',
    });
    await expect(gatewayTo({ kind: 'unix', path: 'engine.sock' })).rejects.toMatchObject({
      code: 'unsafe-path',
    });
  });
});

/** Stands in for the `security` CLI; the tests never touch the real Keychain. */
function fakeKeychain(options: { item?: string; code?: number | null } = {}) {
  const state = { item: options.item, args: [] as string[] };
  const security: SecurityRunner = (args, stdin = '') => {
    state.args.push(...args);
    if (options.code !== undefined) return Promise.resolve({ code: options.code, stdout: '' });
    if (args[0] === '-i') {
      state.item ??= / -w (\S+)\n$/.exec(stdin)?.[1];
      return Promise.resolve({ code: 0, stdout: '' });
    }
    if (args[0] === 'delete-generic-password') {
      const code = state.item === undefined ? 44 : 0;
      state.item = undefined;
      return Promise.resolve({ code, stdout: '' });
    }
    return Promise.resolve(
      state.item === undefined ? { code: 44, stdout: '' } : { code: 0, stdout: `${state.item}\n` },
    );
  };
  return { state, security };
}

describe('token store', () => {
  it('keeps a new token in the Keychain, out of the arguments and off the disk', async () => {
    const filePath = join(await temporaryDir(), 'gateway-token');
    const { state, security } = fakeKeychain();
    const first = await loadOrCreateToken({ filePath, security });
    expect(first).toEqual({
      token: expect.stringMatching(/^[0-9a-f]{64}$/),
      source: 'keychain',
    });
    expect(state.args.join(' ')).not.toContain(first.token);
    expect(await loadOrCreateToken({ filePath, security })).toEqual(first);
    await expect(lstat(filePath)).rejects.toMatchObject({ code: 'ENOENT' });

    const other = fakeKeychain();
    expect((await loadOrCreateToken({ filePath, security: other.security })).token).not.toBe(
      first.token,
    );
  });

  it('falls back to a 0600 file and stays with it when the Keychain works again', async () => {
    const dir = join(await temporaryDir(), '.memfit');
    const filePath = join(dir, 'gateway-token');
    for (const code of [null, 36]) {
      const { security } = fakeKeychain({ code });
      const { token, source } = await loadOrCreateToken({ filePath, security });
      expect(source).toBe('file');
      expect(await readFile(filePath, 'utf8')).toBe(`${token}\n`);
      expect([await modeOf(dir), await modeOf(filePath)]).toEqual([0o700, 0o600]);
      const working = fakeKeychain({ item: 'cd'.repeat(32) });
      expect(await loadOrCreateToken({ filePath, security: working.security })).toEqual({
        token,
        source: 'file',
      });
    }
    expect(await readdir(dir)).toEqual(['gateway-token']);
  });

  it('gives processes that start together one token', async () => {
    const filePath = join(await temporaryDir(), 'gateway-token');
    const { security } = fakeKeychain({ code: null });
    const all = await Promise.all(
      Array.from({ length: 8 }, () => loadOrCreateToken({ filePath, security })),
    );
    expect(new Set(all.map(({ token }) => token)).size).toBe(1);
  });

  it('keeps the token of a process that was faster', async () => {
    const filePath = join(await temporaryDir(), 'gateway-token');
    const { security } = fakeKeychain({ code: null });
    let faster = '';
    const slow = await loadOrCreateToken({
      filePath,
      security: async (args, stdin) => {
        // The slow process has already seen that there is no file.
        faster = (await loadOrCreateToken({ filePath, security })).token;
        return security(args, stdin);
      },
    });
    expect(slow.token).toBe(faster);
  });

  it('refuses a token file that others could read, a symlink and a damaged token', async () => {
    const dir = await temporaryDir();
    const { security } = fakeKeychain({ code: null });
    const load = (name: string) => loadOrCreateToken({ filePath: join(dir, name), security });
    await writeFile(join(dir, 'open'), 'ab'.repeat(32));
    await chmod(join(dir, 'open'), 0o644);
    await expect(load('open')).rejects.toMatchObject({ code: 'unsafe-path' });
    await writeFile(join(dir, 'good'), 'ab'.repeat(32), { mode: 0o600 });
    expect((await load('good')).source).toBe('file');
    await symlink(join(dir, 'good'), join(dir, 'link'));
    await expect(load('link')).rejects.toMatchObject({ code: 'token-store' });
    await writeFile(join(dir, 'short'), 'abab', { mode: 0o600 });
    const error = await load('short').catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'token-invalid' });
    expect(String(error)).not.toContain('abab');
    await expect(
      loadOrCreateToken({
        filePath: join(dir, 'none'),
        security: fakeKeychain({ item: 'x' }).security,
      }),
    ).rejects.toMatchObject({ code: 'token-invalid' });
  });
});

describe('findToken', () => {
  const inKeychain = 'cd'.repeat(32);
  const inFile = 'ab'.repeat(32);

  it.each([
    ['present', { item: inKeychain }],
    ['missing', {}],
    ['unusable', { code: 36 }],
    ['unusable', { code: null }],
  ] as const)('reports a Keychain item as %s (%o), and the file', async (keychain, options) => {
    const dir = await temporaryDir();
    const { state, security } = fakeKeychain(options);
    const home = join(dir, '.memfit');
    const filePath = join(home, 'gateway-token');
    // Exact results: a token value in any field would fail.
    expect(await findToken({ filePath, security })).toEqual({
      keychain,
      file: 'missing',
      filePath,
    });
    expect(await readdir(dir)).toEqual([]);

    await mkdir(home, { mode: 0o700 });
    await writeFile(filePath, inFile, { mode: 0o600 });
    expect(await findToken({ filePath, security })).toEqual({
      keychain,
      file: 'present',
      filePath,
    });
    expect(await readdir(home)).toEqual(['gateway-token']);
    expect(await readFile(filePath, 'utf8')).toBe(inFile);

    // It asks for the item only, never for its secret (`-w`), and adds none.
    const lookup = ['find-generic-password', '-a', 'memfit', '-s', 'memfit-gateway'];
    expect(state.args).toEqual([...lookup, ...lookup]);
    expect(state.item).toBe('item' in options ? options.item : undefined);
  });

  it('reports a path it cannot inspect', async () => {
    const parent = join(await temporaryDir(), 'file');
    await writeFile(parent, '');
    const { security } = fakeKeychain();
    await expect(
      findToken({ filePath: join(parent, 'gateway-token'), security }),
    ).rejects.toMatchObject({ code: 'token-store' });
  });
});

describe('removeToken', () => {
  it('deletes the Keychain item and the file, and says what was there', async () => {
    const filePath = join(await temporaryDir(), 'gateway-token');
    const { state, security } = fakeKeychain({ item: 'cd'.repeat(32) });
    await writeFile(filePath, 'ab'.repeat(32), { mode: 0o600 });
    expect(await removeToken({ filePath, security })).toEqual({
      keychain: 'removed',
      file: 'removed',
    });
    expect(state.item).toBeUndefined();
    expect(state.args).toEqual(['delete-generic-password', '-a', 'memfit', '-s', 'memfit-gateway']);
    await expect(lstat(filePath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await removeToken({ filePath, security })).toEqual({
      keychain: 'missing',
      file: 'missing',
    });
  });

  it('deletes the file when the Keychain cannot be used, and does not hide that', async () => {
    const dir = await temporaryDir();
    const filePath = join(dir, 'gateway-token');
    for (const code of [null, 36]) {
      const { security } = fakeKeychain({ code });
      await writeFile(filePath, 'ab'.repeat(32), { mode: 0o600 });
      expect(await removeToken({ filePath, security })).toEqual({
        keychain: 'unusable',
        file: 'removed',
      });
    }
    const { security } = fakeKeychain();
    await expect(removeToken({ filePath: dir, security })).rejects.toMatchObject({
      code: 'token-store',
    });
  });
});

describe('config file', () => {
  it('uses the defaults only when there is no file', async () => {
    const path = join(await temporaryDir(), 'config.json');
    expect(await loadGatewayConfig(path)).toEqual(DEFAULT_GATEWAY_CONFIG);
    await writeFile(path, JSON.stringify({ ...DEFAULT_GATEWAY_CONFIG, port: 8123 }));
    expect((await loadGatewayConfig(path)).port).toBe(8123);
    for (const text of ['', '{', '{}', JSON.stringify({ ...DEFAULT_GATEWAY_CONFIG, host: '::' })]) {
      await writeFile(path, text);
      await expect(loadGatewayConfig(path), text).rejects.toMatchObject({
        code: 'config-invalid',
      });
    }
  });
});
