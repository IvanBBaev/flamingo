import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TINY_FILLER_SHAPE } from './fakes.ts';
import { DEFAULT_FILLER_SHAPE, planFiller, writeFillerFile } from './gguf-filler.ts';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'memfit-filler-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Parsed = {
  version: number;
  meta: Map<string, unknown>;
  tensors: { name: string; dims: number[]; type: number; offset: number }[];
  infoEnd: number;
};

/** A minimal GGUF v3 reader, independent of the encoder. */
function parseGguf(bytes: Buffer): Parsed {
  let at = 0;
  const u32 = (): number => {
    const value = bytes.readUInt32LE(at);
    at += 4;
    return value;
  };
  const u64 = (): number => {
    const value = Number(bytes.readBigUInt64LE(at));
    at += 8;
    return value;
  };
  const str = (): string => {
    const length = u64();
    const value = bytes.toString('utf8', at, at + length);
    at += length;
    return value;
  };
  const value = (type: number): unknown => {
    switch (type) {
      case 4:
        return u32();
      case 5: {
        const v = bytes.readInt32LE(at);
        at += 4;
        return v;
      }
      case 6: {
        const v = bytes.readFloatLE(at);
        at += 4;
        return v;
      }
      case 8:
        return str();
      case 9: {
        const itemType = u32();
        const count = u64();
        return Array.from({ length: count }, () => value(itemType));
      }
      default:
        throw new Error(`unexpected value type ${type}`);
    }
  };
  expect(bytes.toString('ascii', 0, 4)).toBe('GGUF');
  at = 4;
  const version = u32();
  const tensorCount = u64();
  const kvCount = u64();
  const meta = new Map<string, unknown>();
  for (let i = 0; i < kvCount; i += 1) {
    const key = str();
    meta.set(key, value(u32()));
  }
  const tensors = Array.from({ length: tensorCount }, () => {
    const name = str();
    const dims = Array.from({ length: u32() }, () => u64());
    return { name, dims, type: u32(), offset: u64() };
  });
  return { version, meta, tensors, infoEnd: at };
}

const elementBytes = (type: number): number => (type === 0 ? 4 : 2);

describe('filler GGUF', () => {
  it('plans a llama model of at most the target size', () => {
    for (const target of [64 * 1024, 300 * 1024, 1024 * 1024 + 7]) {
      const plan = planFiller(target, TINY_FILLER_SHAPE);
      expect(plan).not.toBeNull();
      if (plan === null) return;
      expect(plan.totalBytes).toBeLessThanOrEqual(target);
      expect(plan.totalBytes).toBe(plan.header.length + plan.dataBytes);
      // The shortfall is below one feed-forward column per layer.
      expect(target - plan.totalBytes).toBeLessThan(plan.layers * 6 * 32 + 64);
      expect(plan.feedForward).toBeLessThanOrEqual(TINY_FILLER_SHAPE.maxFeedForward);
    }
  });

  it('returns null below one minimal layer', () => {
    expect(planFiller(0, TINY_FILLER_SHAPE)).toBeNull();
    expect(planFiller(1024, TINY_FILLER_SHAPE)).toBeNull();
    expect(planFiller(4 * 1024 * 1024, DEFAULT_FILLER_SHAPE)).toBeNull();
  });

  it('rejects a shape whose tensors would not be aligned', () => {
    expect(() => planFiller(1 << 20, { ...TINY_FILLER_SHAPE, embedding: 40 })).toThrow();
    expect(() => planFiller(1 << 20, { ...TINY_FILLER_SHAPE, heads: 3 })).toThrow();
  });

  it('writes a header that reads back as a consistent GGUF v3 llama model', () => {
    const plan = planFiller(512 * 1024, TINY_FILLER_SHAPE);
    if (plan === null) throw new Error('no plan');
    const parsed = parseGguf(Buffer.from(plan.header));
    expect(parsed.version).toBe(3);
    expect(parsed.meta.get('general.architecture')).toBe('llama');
    expect(parsed.meta.get('general.alignment')).toBe(32);
    expect(parsed.meta.get('llama.block_count')).toBe(plan.layers);
    expect(parsed.meta.get('llama.feed_forward_length')).toBe(plan.feedForward);
    expect(parsed.meta.get('llama.embedding_length')).toBe(32);
    const tokens = parsed.meta.get('tokenizer.ggml.tokens') as string[];
    expect(tokens).toHaveLength(259);
    expect(tokens.slice(0, 4)).toEqual(['<unk>', '<s>', '</s>', '<0x00>']);
    expect(parsed.meta.get('tokenizer.ggml.token_type')).toHaveLength(259);
    expect(parsed.tensors).toHaveLength(2 + 9 * plan.layers);
    expect(parsed.tensors[0]).toMatchObject({ name: 'token_embd.weight', dims: [32, 259] });
    expect(plan.header.length % 32).toBe(0);
    expect(plan.header.length - parsed.infoEnd).toBeLessThan(32);
    let end = 0;
    for (const tensor of parsed.tensors) {
      expect(tensor.offset % 32).toBe(0);
      expect(tensor.offset).toBeGreaterThanOrEqual(end);
      const size = tensor.dims.reduce((a, b) => a * b, 1) * elementBytes(tensor.type);
      end = tensor.offset + size;
    }
    expect(end).toBeLessThanOrEqual(plan.dataBytes);
    expect(plan.dataBytes - end).toBeLessThan(32);
  });

  it('writes the planned file with real zero data', async () => {
    const plan = planFiller(200 * 1024, TINY_FILLER_SHAPE);
    if (plan === null) throw new Error('no plan');
    const path = join(dir, 'filler.gguf');
    await writeFillerFile(path, plan);
    const info = await stat(path);
    expect(info.size).toBe(plan.totalBytes);
    expect(info.mode & 0o777).toBe(0o600);
    const bytes = readFileSync(path);
    expect(bytes.subarray(0, plan.header.length).equals(Buffer.from(plan.header))).toBe(true);
    expect(bytes.subarray(plan.header.length).every((byte) => byte === 0)).toBe(true);
  });

  it('never overwrites an existing file and removes a partial one when aborted', async () => {
    const plan = planFiller(200 * 1024, TINY_FILLER_SHAPE);
    if (plan === null) throw new Error('no plan');
    const existing = join(dir, 'existing.gguf');
    await writeFile(existing, 'keep');
    await expect(writeFillerFile(existing, plan)).rejects.toThrow(/EEXIST/);
    expect(readFileSync(existing, 'utf8')).toBe('keep');

    const aborted = join(dir, 'aborted.gguf');
    await expect(writeFillerFile(aborted, plan, AbortSignal.abort())).rejects.toThrow();
    const controller = new AbortController();
    const big = { ...plan, dataBytes: 16 * 1024 * 1024, totalBytes: 0 };
    const writing = writeFillerFile(aborted, big, controller.signal);
    controller.abort(new Error('stop'));
    await expect(writing).rejects.toThrow('stop');
    expect((await readdir(dir)).sort()).toEqual(['existing.gguf', 'filler.gguf']);
  });
});
