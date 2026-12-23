import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GgufError, readGgufHead, readGgufSummary, type GgufErrorCode } from '../src/index.ts';
import { encodeHead, removeModels, str, syntheticMoe, writeModel } from './builder.ts';

afterEach(removeModels);

async function codeOf(read: Promise<unknown>): Promise<GgufErrorCode | 'accepted'> {
  try {
    await read;
    return 'accepted';
  } catch (error) {
    if (!(error instanceof GgufError)) throw error;
    return error.code;
  }
}

describe('readGgufSummary', () => {
  it('reads the summary of a model file without reading its tensor data', async () => {
    // A hole of 64 GiB after the head: reading it would take minutes; the head takes none.
    const { spec, dataBytes } = syntheticMoe();
    const head = encodeHead(spec);
    const path = await writeModel(head, dataBytes);
    const summary = await readGgufSummary(path);
    expect(summary).toMatchObject({
      architecture: 'synthmoe',
      fileBytes: head.byteLength + dataBytes,
      tensorBytes: dataBytes,
      experts: { count: 4, usedPerToken: 2, bytes: 393_216 },
    });

    const huge = await writeModel(head, 64 * 1024 ** 3);
    expect((await readGgufSummary(huge)).tensorBytes).toBe(64 * 1024 ** 3);
  });

  it('reads a head that is longer than the first read', async () => {
    // A string array of about 9 MB, twice the first read, stands in for a large vocabulary.
    const { spec, dataBytes } = syntheticMoe([
      [
        'tokenizer.ggml.tokens',
        {
          type: 'array',
          of: 'string',
          values: Array.from({ length: 3000 }, (_, i) => String(i).padEnd(3000, 'x')),
        },
      ],
    ]);
    const head = encodeHead(spec);
    expect(head.byteLength).toBeGreaterThan(8 * 1024 * 1024);
    const path = await writeModel(head, dataBytes);
    const { head: parsed } = await readGgufHead(path);
    expect(parsed.skipped.has('tokenizer.ggml.tokens')).toBe(true);
    expect((await readGgufSummary(path)).tensorCount).toBe(12);

    expect(await codeOf(readGgufSummary(path, { limits: { maxHeadBytes: 1024 * 1024 } }))).toBe(
      'limit',
    );
  }, 60_000);

  it('rejects a truncated file, a wrong magic and an oversized count with its own error', async () => {
    const { spec, dataBytes } = syntheticMoe();
    const head = encodeHead(spec);
    expect(await codeOf(readGgufSummary(await writeModel(head, dataBytes - 32)))).toBe('truncated');
    expect(await codeOf(readGgufSummary(await writeModel(head.subarray(0, 200), 0)))).toBe(
      'truncated',
    );
    expect(await codeOf(readGgufSummary(await writeModel(new Uint8Array(0), 0)))).toBe('truncated');
    expect(await codeOf(readGgufSummary(await writeModel(encodeHead({ magic: 'GGML' }), 0)))).toBe(
      'bad-magic',
    );
    expect(
      await codeOf(readGgufSummary(await writeModel(encodeHead({ tensorCount: 2n ** 50n }), 0))),
    ).toBe('limit');
    expect(
      await codeOf(
        readGgufSummary(
          await writeModel(encodeHead({ metadata: [['general.architecture', str('x')]] }), 0),
        ),
      ),
    ).toBe('missing-key');
  });

  it('reports a file it cannot read as a GgufError, never a raw one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'memfit-gguf-io-'));
    try {
      const missing = readGgufSummary(join(dir, 'missing.gguf'));
      await expect(missing).rejects.toBeInstanceOf(GgufError);
      await expect(missing).rejects.toThrow(/cannot read .*missing\.gguf \(ENOENT\)/);
      expect(await codeOf(readGgufSummary(dir))).toBe('io');

      const text = join(dir, 'notes.txt');
      await writeFile(text, 'this is not a model\n');
      expect(await codeOf(readGgufSummary(text))).toBe('bad-magic');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
