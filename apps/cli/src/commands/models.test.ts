import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXIT } from '../command.ts';
import { runImport } from './import.ts';
import { MODELS_USAGE, runModels } from './models.ts';

/** A GGUF header with the metadata of a small Q4_K_M model and no tensors. */
function tinyGguf(): Buffer {
  const u32 = (value: number) => Buffer.from(Uint32Array.of(value).buffer);
  const u64 = (value: number) => Buffer.from(BigUint64Array.of(BigInt(value)).buffer);
  const text = (value: string) => Buffer.concat([u64(value.length), Buffer.from(value)]);
  const numbers = Object.entries({
    'general.file_type': 15,
    'llama.context_length': 40_960,
    'llama.embedding_length': 64,
    'llama.block_count': 2,
    'llama.attention.head_count': 4,
  });
  const head = Buffer.concat([
    Buffer.from('GGUF'),
    u32(3),
    u64(0),
    u64(numbers.length + 1),
    text('general.architecture'),
    u32(8),
    text('llama'),
    ...numbers.flatMap(([key, value]) => [text(key), u32(4), u32(value)]),
  ]);
  return Buffer.concat([head, Buffer.alloc((32 - (head.length % 32)) % 32)]);
}

const GGUF = tinyGguf();
const SHA256 = createHash('sha256').update(GGUF).digest('hex');

describe('memfit models', { timeout: 60_000 }, () => {
  let home: string;
  let dir: string;
  let catalogueFile: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-models-'));
    dir = join(home, '.memfit', 'models');
    catalogueFile = join(home, 'catalogue.json');
    const source = {
      kind: 'huggingface',
      repo: 'owner/tiny',
      revision: 'a'.repeat(40),
      file: 'tiny.gguf',
    };
    const entry = {
      id: 'tiny-q4',
      name: 'Tiny (Q4)',
      source,
      sha256: SHA256,
      sizeBytes: GGUF.length,
      quantisation: 'Q4_K_M',
      licence: 'Apache-2.0',
      licenceUrl: 'https://example.org/LICENSE',
    };
    await writeFile(
      catalogueFile,
      JSON.stringify({ schema: 'memfit.catalogue/1', models: [entry] }),
    );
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
    const code = await runModels(args, io, { home, catalogueFile });
    return { code, stdout, stderr };
  }

  /** A downloaded model, an imported one and a broken link. */
  async function fill(): Promise<string> {
    const target = join(home, 'real.gguf');
    await writeFile(target, 'model');
    for (const id of ['tiny-q4', 'hf-real', 'hf-gone']) {
      await mkdir(join(dir, id), { recursive: true });
    }
    await writeFile(join(dir, 'tiny-q4', 'tiny.gguf'), 'model');
    await symlink(target, join(dir, 'hf-real', 'real.gguf'));
    await symlink(join(home, 'gone.gguf'), join(dir, 'hf-gone', 'gone.gguf'));
    return target;
  }

  it('prints its usage', async () => {
    expect(await run('--help')).toEqual({ code: EXIT.ok, stdout: MODELS_USAGE, stderr: '' });
  });

  it('says how to fill an empty store', async () => {
    const { code, stdout, stderr } = await run('ls');
    expect(code).toBe(EXIT.ok);
    expect(stdout).toBe('');
    expect(stderr).toBe(`no models in ${dir}; get one with 'memfit pull' or 'memfit import'\n`);
    expect(existsSync(dir)).toBe(false);
  });

  it('lists the models with their origin, with and without ls', async () => {
    const target = await fill();
    const { code, stdout } = await run();
    expect(code).toBe(EXIT.ok);
    expect(stdout.split('\n')).toEqual([
      'ID       FILE       SIZE      QUANT  ORIGIN',
      `hf-gone  gone.gguf  0.00 GiB  -      imported (broken) -> ${join(home, 'gone.gguf')}`,
      `hf-real  real.gguf  0.00 GiB  -      imported -> ${target}`,
      'tiny-q4  tiny.gguf  0.00 GiB  -      catalogue',
      '',
    ]);
    expect((await run('ls', '--dir', dir)).stdout).toBe(stdout);
  });

  it('removes a model and keeps the file of an imported one', async () => {
    const target = await fill();
    expect(await run('rm', 'tiny-q4')).toMatchObject({
      code: EXIT.ok,
      stdout: 'tiny-q4: freed 0.00 GiB\n',
    });
    expect((await run('rm', 'hf-real')).code).toBe(EXIT.ok);
    expect(existsSync(join(dir, 'tiny-q4'))).toBe(false);
    expect(existsSync(join(dir, 'hf-real'))).toBe(false);
    expect(existsSync(target)).toBe(true);
  });

  it('shows with --dry-run what gc removes', async () => {
    await fill();
    await mkdir(join(dir, '.partial'));
    const partial = join(dir, '.partial', 'old--old.gguf.part');
    await writeFile(partial, 'half');
    await utimes(partial, new Date(0), new Date(0));

    const link = join(dir, 'hf-gone', 'gone.gguf');
    const planned = await run('gc', '--dry-run');
    expect(planned).toEqual({
      code: EXIT.ok,
      stdout:
        `would remove broken link: ${link} (0.00 GiB)\n` +
        `would remove empty model directory: ${join(dir, 'hf-gone')} (0.00 GiB)\n` +
        `would remove unfinished download: ${partial} (0.00 GiB)\n` +
        'would remove 3 items, 0.00 GiB\n',
      stderr: '',
    });
    expect(existsSync(partial)).toBe(true);

    const removed = await run('gc');
    expect(removed.stdout).toBe(planned.stdout.replaceAll('would remove', 'removed'));
    expect(existsSync(partial)).toBe(false);
    expect(existsSync(join(dir, 'hf-gone'))).toBe(false);
    expect(existsSync(join(dir, 'tiny-q4', 'tiny.gguf'))).toBe(true);
    expect((await run('gc')).stdout).toBe('removed 0 items, 0.00 GiB\n');
  });

  /** The downloaded model as the catalogue has it. */
  async function download(): Promise<string> {
    const path = join(dir, 'tiny-q4', 'tiny.gguf');
    await mkdir(join(dir, 'tiny-q4'), { recursive: true });
    await writeFile(path, GGUF);
    return path;
  }

  it('shows what is known about a model', async () => {
    const path = await download();
    const { code, stdout, stderr } = await run('info', 'tiny-q4');
    expect({ code, stderr }).toEqual({ code: EXIT.ok, stderr: '' });
    expect(stdout.split('\n')).toEqual([
      'id            tiny-q4',
      'file          tiny.gguf',
      `path          ${path}`,
      'origin        catalogue',
      `size          0.00 GiB (${GGUF.length} bytes)`,
      `digest        sha256 ${SHA256} (catalogue)`,
      'licence       Apache-2.0 (https://example.org/LICENSE)',
      'architecture  llama',
      'quantisation  Q4_K_M',
      'parameters    0',
      'context       40,960 tokens',
      '',
    ]);
  });

  it('shows what is not known about a model', async () => {
    await fill();
    const { code, stdout } = await run('info', 'hf-gone');
    expect(code).toBe(EXIT.ok);
    expect(stdout).toContain('digest   not recorded\nlicence  not known\n');
    expect(stdout).toContain('gguf     the file is missing\n');
    expect((await run('info', 'hf-real')).stdout).toContain('gguf     not readable as GGUF\n');
  });

  it('verifies the models and exits 1 on a change or a missing file', async () => {
    const path = await download();
    expect(await run('verify')).toEqual({
      code: EXIT.ok,
      stdout: 'ok  tiny-q4  tiny.gguf\n',
      stderr: '',
    });
    const changed = Buffer.from(GGUF);
    changed[0] = 0;
    await writeFile(path, changed);
    const actual = createHash('sha256').update(changed).digest('hex');
    expect(await run('verify', 'tiny-q4')).toEqual({
      code: EXIT.failure,
      stdout: `changed  tiny-q4  tiny.gguf\n  sha256 is ${actual}, expected ${SHA256} (catalogue)\n`,
      stderr: '',
    });
    await fill();
    expect(await run('verify', 'hf-gone')).toMatchObject({
      code: EXIT.failure,
      stdout: 'missing  hf-gone  gone.gguf\n',
    });
    expect(await run('verify', 'hf-real')).toMatchObject({
      code: EXIT.ok,
      stdout: 'no digest recorded  hf-real  real.gguf\n',
    });
    const all = await run('verify');
    expect(all.code).toBe(EXIT.failure);
    expect(all.stdout.split('\n').filter((line) => /^\S/.test(line))).toHaveLength(3);
  });

  it('prints the listings as JSON with what the text shows', async () => {
    expect(await run('ls', '--json')).toMatchObject({
      code: EXIT.ok,
      stdout: '{\n  "models": []\n}\n',
    });
    const target = await fill();
    const path = await download();
    await writeFile(join(dir, 'tiny-q4', 'odd\u0085\u007f.gguf'), '');
    const { code, stdout } = await run('--json');
    expect(code).toBe(EXIT.ok);
    expect(stdout.replaceAll('\n', '')).not.toMatch(/\p{Cc}/u);
    expect(JSON.parse(stdout)).toMatchObject({
      models: [
        { id: 'hf-gone', file: 'gone.gguf', bytes: 0, origin: 'imported', broken: true },
        { id: 'hf-real', file: 'real.gguf', bytes: 5, origin: 'imported', target, summary: null },
        { id: 'tiny-q4', file: 'odd\u0085\u007f.gguf', bytes: 0 },
        {
          id: 'tiny-q4',
          file: 'tiny.gguf',
          bytes: GGUF.length,
          origin: 'catalogue',
          target: null,
          summary: { quantisation: 'Q4_K_M' },
        },
      ],
    });
    const info = await run('info', 'tiny-q4', '--json');
    expect((JSON.parse(info.stdout) as { models: unknown[] }).models[1]).toMatchObject({
      id: 'tiny-q4',
      file: 'tiny.gguf',
      path,
      bytes: GGUF.length,
      origin: 'catalogue',
      digest: { sha256: SHA256, source: 'catalogue' },
      licence: { id: 'Apache-2.0', url: 'https://example.org/LICENSE' },
      summary: {
        architecture: 'llama',
        quantisation: 'Q4_K_M',
        parameterCount: 0,
        trainedContext: 40_960,
      },
    });
  });

  it('opens no connection and writes no network log', async () => {
    const connect = vi.spyOn(Socket.prototype, 'connect');
    try {
      await download();
      const source = join(home, '.lmstudio', 'models', 'a', 'b');
      await mkdir(source, { recursive: true });
      await writeFile(join(source, 'c.gguf'), Buffer.concat([GGUF, Buffer.alloc(2 ** 20)]));
      const io = { stdout: () => undefined, stderr: () => undefined };
      const from = ['--from', 'lmstudio'];
      expect(await runImport([...from, '--list', '--json'], io, { home, env: {} })).toBe(EXIT.ok);
      expect(await runImport([...from, '--all'], io, { home, env: {} })).toBe(EXIT.ok);
      for (const args of [['ls', '--json'], ['info', 'tiny-q4'], ['verify']]) {
        expect((await run(...args)).code).toBe(EXIT.ok);
      }
      expect(connect).not.toHaveBeenCalled();
      expect(await readdir(join(home, '.memfit'))).toEqual(['models']);
    } finally {
      connect.mockRestore();
    }
  });

  it('exits 1 for info and verify when the catalogue cannot be read', async () => {
    await download();
    catalogueFile = join(home, 'none.json');
    for (const args of [['info', 'tiny-q4'], ['verify']]) {
      const { code, stdout, stderr } = await run(...args);
      expect({ code, stdout }).toEqual({ code: EXIT.failure, stdout: '' });
      expect(stderr).toContain('none.json: cannot be read');
    }
    expect((await run('ls')).code).toBe(EXIT.ok);
  });

  it('exits 2 while the model is being pulled', async () => {
    await fill();
    await mkdir(join(dir, '.partial'));
    await writeFile(join(dir, '.partial', 'tiny-q4--a.gguf.part.lock'), `${process.pid}\n`);
    const { code, stderr } = await run('rm', 'tiny-q4');
    expect(code).toBe(EXIT.usage);
    expect(stderr).toContain(`process ${process.pid} is pulling`);
  });

  it('exits 1 when the directory cannot be read', async () => {
    const file = join(home, 'file');
    await writeFile(file, '');
    const { code, stderr } = await run('ls', '--dir', file);
    expect(code).toBe(EXIT.failure);
    expect(stderr).toContain('memfit models: cannot list the models');
  });

  it.each([
    ['an unknown subcommand', ['purge']],
    ['an unknown flag', ['--nope']],
    ['an empty --dir', ['--dir=']],
    ['a model with ls', ['ls', 'tiny-q4']],
    ['rm without a model', ['rm']],
    ['rm with two models', ['rm', 'a', 'b']],
    ['rm of an unknown model', ['rm', 'no-such-model']],
    ['rm of a path', ['rm', '../models']],
    ['--dry-run with rm', ['rm', 'tiny-q4', '--dry-run']],
    ['info without a model', ['info']],
    ['info of an unknown model', ['info', 'no-such-model']],
    ['verify of an unknown model', ['verify', 'no-such-model']],
    ['verify of two models', ['verify', 'a', 'b']],
    ['verify of a path', ['verify', '../models']],
    ['--json with verify', ['verify', '--json']],
    ['--json with gc', ['gc', '--json']],
  ])('exits 2 for %s', async (_what, args) => {
    await fill();
    const { code, stdout, stderr } = await run(...args);
    expect(code).toBe(EXIT.usage);
    expect(stdout).toBe('');
    expect(stderr).toContain('memfit models: ');
    expect(existsSync(join(dir, 'tiny-q4', 'tiny.gguf'))).toBe(true);
  });
});
