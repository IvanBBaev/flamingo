import { existsSync } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT } from '../command.ts';
import { IMPORT_USAGE, runImport } from './import.ts';

describe('memfit import', { timeout: 60_000 }, () => {
  let home: string;
  let source: string;
  let store: string;
  let env: Record<string, string>;

  beforeEach(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), 'memfit-cli-import-')));
    source = join(home, '.lmstudio', 'models');
    store = join(home, '.memfit', 'models');
    env = {};
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  async function run(...args: string[]) {
    let stdout = '';
    let stderr = '';
    const io = {
      stdout: (text: string) => void (stdout += text),
      stderr: (text: string) => void (stderr += text),
    };
    const code = await runImport(args, io, { home, env });
    return { code, stdout, stderr };
  }

  /** Large enough to count as a model; all but the first bytes are a hole. */
  async function put(path: string): Promise<string> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, 'GGUF');
    await truncate(path, 2 ** 20);
    return path;
  }

  const fill = async () => ({
    small: await put(join(source, 'acme', 'tiny', 'tiny-q4.gguf')),
    large: await put(join(source, 'acme', 'tiny', 'tiny-q8.gguf')),
  });

  it('prints its usage', async () => {
    expect(await run('--help')).toEqual({ code: EXIT.ok, stdout: IMPORT_USAGE, stderr: '' });
  });

  it('lists what can be imported as JSON', async () => {
    const list = ['--from', 'lmstudio', '--list', '--json'];
    const none = await run(...list);
    expect(none).toMatchObject({ code: EXIT.ok, stdout: '{\n  "models": []\n}\n' });
    expect(none.stderr).toContain('no GGUF models of lmstudio');
    const { small, large } = await fill();
    const { code, stdout, stderr } = await run(...list);
    expect({ code, stderr }).toEqual({ code: EXIT.ok, stderr: '' });
    const model = { source: 'lmstudio', bytes: 2 ** 20, summary: null };
    expect(JSON.parse(stdout)).toEqual({
      models: [
        { ...model, name: 'acme/tiny/tiny-q4.gguf', path: small },
        { ...model, name: 'acme/tiny/tiny-q8.gguf', path: large },
      ],
    });
    expect((await run('--from', 'lmstudio', '--all', '--json')).code).toBe(EXIT.usage);
    expect(existsSync(store)).toBe(false);
  });

  it('lists what can be imported', async () => {
    const { small, large } = await fill();
    const { code, stdout } = await run('--from', 'lmstudio', '--list');
    expect(code).toBe(EXIT.ok);
    expect(stdout.split('\n')).toEqual([
      'NAME                    SIZE      QUANT  PATH',
      `acme/tiny/tiny-q4.gguf  0.00 GiB  -      ${small}`,
      `acme/tiny/tiny-q8.gguf  0.00 GiB  -      ${large}`,
      '',
    ]);
    expect(existsSync(store)).toBe(false);
  });

  it.each(['--list', '--all'])(
    'says with %s where it looked when nothing is there',
    async (flag) => {
      env = { OLLAMA_MODELS: join(home, 'elsewhere') };
      const { code, stdout, stderr } = await run('--from', 'ollama', flag);
      expect(code).toBe(EXIT.ok);
      expect(stdout).toBe('');
      expect(stderr).toBe(`no GGUF models of ollama in ${join(home, 'elsewhere')}\n`);
    },
  );

  it.each(['acme/tiny/tiny-q4.gguf', 'TINY-Q4'])('links the one model named %s', async (name) => {
    const { small } = await fill();
    const { code, stdout } = await run('--from', 'lmstudio', name);
    expect(code).toBe(EXIT.ok);
    expect(stdout).toBe(`lmstudio-acme-tiny-tiny-q4  ->  ${small}\n`);
    expect(await readdir(store)).toEqual(['lmstudio-acme-tiny-tiny-q4']);
    const link = join(store, 'lmstudio-acme-tiny-tiny-q4', 'tiny-q4.gguf');
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
  });

  it('prefers an exact name to a part of another one', async () => {
    await fill();
    await put(join(source, 'acme', 'tiny', 'tiny-q4.gguf.gguf'));
    const { code } = await run('--from', 'lmstudio', 'acme/tiny/tiny-q4.gguf');
    expect(code).toBe(EXIT.ok);
  });

  it('exits 2 and shows the names when several match', async () => {
    const { small, large } = await fill();
    const { code, stdout, stderr } = await run('--from', 'lmstudio', 'tiny-q');
    expect(code).toBe(EXIT.usage);
    expect(stdout).toBe('');
    expect(stderr).toContain(`acme/tiny/tiny-q4.gguf  ${small}\n`);
    expect(stderr).toContain(`acme/tiny/tiny-q8.gguf  ${large}\n`);
    expect(existsSync(store)).toBe(false);
  });

  it('imports all of them into --dir, and again without a change', async () => {
    await fill();
    const dir = join(home, 'other');
    const first = await run('--from', 'lmstudio', '--all', '--dir', dir);
    expect(first.code).toBe(EXIT.ok);
    expect(first.stdout.trimEnd().split('\n')).toHaveLength(2);
    expect(await readdir(dir)).toHaveLength(2);
    expect(existsSync(store)).toBe(false);
    expect(await run('--from', 'lmstudio', '--all', '--dir', dir)).toEqual(first);
  });

  it('imports the others with --all when one is refused', async () => {
    const { large } = await fill();
    const taken = join(store, 'lmstudio-acme-tiny-tiny-q4');
    await mkdir(taken, { recursive: true });
    await writeFile(join(taken, 'tiny-q4.gguf'), 'mine');
    const { code, stdout, stderr } = await run('--from', 'lmstudio', '--all');
    expect(code).toBe(EXIT.usage);
    expect(stdout).toBe(`lmstudio-acme-tiny-tiny-q8  ->  ${large}\n`);
    expect(stderr).toContain('exists and is not a link to');
  });

  it('exits 1 when the store cannot be written', async () => {
    await fill();
    const file = join(home, 'file');
    await writeFile(file, '');
    const { code, stderr } = await run('--from', 'lmstudio', 'tiny-q4', '--dir', join(file, 'x'));
    expect(code).toBe(EXIT.failure);
    expect(stderr).toContain('memfit import: ');
  });

  it.each([
    ['no source', ['--list']],
    ['an unknown source', ['--from', 'other', '--list']],
    ['a source from the prototype', ['--from', 'toString', '--list']],
    ['nothing to do', ['--from', 'lmstudio']],
    ['a name with --all', ['--from', 'lmstudio', '--all', 'tiny-q4']],
    ['--list with --all', ['--from', 'lmstudio', '--all', '--list']],
    ['two names', ['--from', 'lmstudio', 'tiny-q4', 'tiny-q8']],
    ['an empty name', ['--from', 'lmstudio', '']],
    ['an empty --dir', ['--from', 'lmstudio', '--all', '--dir=']],
    ['an unknown flag', ['--from', 'lmstudio', '--copy']],
    ['a name nothing has', ['--from', 'lmstudio', 'no-such-model']],
    ['a name when there are no models', ['--from', 'hf', 'tiny-q4']],
  ])('exits 2 for %s', async (_what, args) => {
    await fill();
    const { code, stdout, stderr } = await run(...args);
    expect(code).toBe(EXIT.usage);
    expect(stdout).toBe('');
    expect(stderr).toContain('memfit import: ');
    expect(existsSync(store)).toBe(false);
  });
});
