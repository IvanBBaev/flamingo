import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { describeModel, modelFiles } from './model.ts';

let root = '';
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'memfit-model-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A model directory `<root>/<parent>/tiny-Q4_K_M` with two files, one of them nested. */
async function modelDir(parent: string): Promise<string> {
  const dir = join(root, parent, 'tiny-Q4_K_M');
  await mkdir(join(dir, 'weights'), { recursive: true });
  await writeFile(join(dir, 'config.json'), '{}');
  await writeFile(join(dir, 'weights', 'a.bin'), 'abc');
  return dir;
}

describe('P0-35: model directories', () => {
  it('AC1: the digest does not depend on the location or on dot files', async () => {
    const first = await modelDir('one');
    const second = await modelDir('two');
    const before = await describeModel(first);
    expect(before).toEqual({
      file: 'tiny-Q4_K_M',
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
      sizeBytes: 5,
      quant: 'Q4_K_M',
      arch: 'unknown',
    });
    await writeFile(join(second, '.DS_Store'), 'finder');
    await mkdir(join(second, 'weights', '.state'));
    await writeFile(join(second, 'weights', '.state', 'usage'), 'engine');
    expect(await describeModel(second)).toEqual(before);
  });

  it('AC1: the digest changes when a file is renamed, moved or edited', async () => {
    const dir = await modelDir('one');
    const digests = [(await describeModel(dir)).sha256];
    await rename(join(dir, 'weights', 'a.bin'), join(dir, 'weights', 'b.bin'));
    digests.push((await describeModel(dir)).sha256);
    await rename(join(dir, 'weights', 'b.bin'), join(dir, 'b.bin'));
    digests.push((await describeModel(dir)).sha256);
    await writeFile(join(dir, 'b.bin'), 'abd');
    digests.push((await describeModel(dir)).sha256);
    expect(new Set(digests).size).toBe(digests.length);
  });

  it('follows links to files and directories and sorts by relative path', async () => {
    const dir = await modelDir('one');
    const linked = join(root, 'linked');
    await mkdir(linked);
    await symlink(join(dir, 'weights'), join(linked, 'weights'));
    await symlink(join(dir, 'config.json'), join(linked, 'config.json'));
    expect((await modelFiles(linked)).files.map((f) => f.path)).toEqual([
      'config.json',
      'weights/a.bin',
    ]);
    expect((await describeModel(linked)).sha256).toBe((await describeModel(dir)).sha256);
  });

  it('AC2: refuses an empty directory and names it', async () => {
    const dir = join(root, 'empty');
    await mkdir(join(dir, 'nested'), { recursive: true });
    await writeFile(join(dir, '.DS_Store'), 'finder');
    await expect(describeModel(dir)).rejects.toThrow(`model directory is empty: ${dir}`);
  });

  it('AC2: refuses a link cycle and names it', async () => {
    const dir = await modelDir('one');
    const link = join(dir, 'weights', 'up');
    await symlink(dir, link);
    await expect(describeModel(dir)).rejects.toThrow(`model directory has a link cycle: ${link}`);
    const self = join(root, 'self');
    await symlink(self, self);
    await expect(describeModel(self)).rejects.toThrow(self);
  });

  it('refuses what is neither a file nor a directory', async () => {
    const path = join(root, 's');
    const server = createServer();
    await new Promise<void>((done) => server.listen(path, done));
    try {
      await expect(describeModel(path)).rejects.toThrow(
        `model is not a file or a directory: ${path}`,
      );
    } finally {
      await new Promise((done) => server.close(done));
    }
  });
});
