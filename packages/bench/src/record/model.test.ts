import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { memoryBreakdown, readGgufSummary } from '@memfit/gguf-meta';
import {
  absent,
  encodeHead,
  removeModels,
  syntheticMoe,
  u32,
  writeModel,
} from '../../../gguf-meta/test/builder.ts';
import { describeModel, fileSha256, modelAtContext, modelFiles } from './model.ts';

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
      quant: 'unknown',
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

describe('P0-61: facts from the GGUF header', () => {
  afterEach(removeModels);

  /** A synthetic mixture-of-experts GGUF with some metadata replaced. */
  async function moe(...overrides: Parameters<typeof syntheticMoe>): Promise<string> {
    const { spec, dataBytes } = syntheticMoe(...overrides);
    return writeModel(encodeHead(spec), dataBytes);
  }

  it('AC1: names the architecture, the quantisation and the experts', async () => {
    const path = await moe();
    expect(await describeModel(path)).toMatchObject({
      file: 'model.gguf',
      sha256: await fileSha256(path),
      quant: 'F16',
      arch: 'synthmoe',
      experts: { count: 4, usedPerToken: 2, bytes: 393_216 },
    });
  });

  it('AC1: a directory, even one that holds a GGUF file, has unknown facts', async () => {
    const dir = await modelDir('one');
    await rename(await moe(), join(dir, 'model.gguf'));
    const model = await modelAtContext(await describeModel(dir), 4096);
    expect(model).toMatchObject({ quant: 'unknown', arch: 'unknown' });
    expect(Object.keys(model)).toEqual(['file', 'sha256', 'sizeBytes', 'quant', 'arch']);
  });

  it('keeps unknown for a quantisation the header does not name', async () => {
    for (const value of [absent, u32(9999)])
      expect(await describeModel(await moe([['general.file_type', value]]))).toMatchObject({
        quant: 'unknown',
        arch: 'synthmoe',
      });
  });

  it('AC2: the estimate is the one of gguf-meta for the context', async () => {
    const path = await moe();
    const described = await describeModel(path);
    const summary = await readGgufSummary(path);
    for (const ctx of [2048, 8192]) {
      const { estimate, ...model } = await modelAtContext(described, ctx);
      expect(estimate).toEqual(memoryBreakdown(summary, ctx));
      expect({ ...model, summary }).toEqual(described);
    }
  });

  it('has no estimate for a context that gguf-meta refuses', async () => {
    const model = await modelAtContext(await describeModel(await moe()), 0);
    expect(model).not.toHaveProperty('estimate');
    expect(model.arch).toBe('synthmoe');
  });
});
