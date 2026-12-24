import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT } from '../command.ts';
import { MODELS_USAGE, runModels } from './models.ts';

describe('memfit models', { timeout: 60_000 }, () => {
  let home: string;
  let dir: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'memfit-cli-models-'));
    dir = join(home, '.memfit', 'models');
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
    const code = await runModels(args, io, { home });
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
  ])('exits 2 for %s', async (_what, args) => {
    await fill();
    const { code, stdout, stderr } = await run(...args);
    expect(code).toBe(EXIT.usage);
    expect(stdout).toBe('');
    expect(stderr).toContain('memfit models: ');
    expect(existsSync(join(dir, 'tiny-q4', 'tiny.gguf'))).toBe(true);
  });
});
