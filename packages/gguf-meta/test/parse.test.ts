import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMITS,
  GgufError,
  MoreBytesNeeded,
  parseGgufHead,
  tensorDataBytes,
  type GgufErrorCode,
} from '../src/index.ts';
import { encodeHead, layout, str, syntheticMoe, u32, u64, type HeadSpec } from './builder.ts';

/** The error code of parsing `head` as a file with `dataBytes` of tensor data. */
function rejection(head: Uint8Array, dataBytes = 0): GgufErrorCode | 'accepted' {
  try {
    parseGgufHead(head, head.byteLength + dataBytes);
    return 'accepted';
  } catch (error) {
    if (!(error instanceof GgufError)) throw error;
    return error.code;
  }
}

const reject = (spec: HeadSpec, dataBytes = 0) => rejection(encodeHead(spec), dataBytes);
const messageOf = (spec: HeadSpec, dataBytes = 0): string => {
  try {
    parseGgufHead(encodeHead(spec), encodeHead(spec).byteLength + dataBytes);
  } catch (error) {
    return (error as Error).message;
  }
  return '';
};

describe('parseGgufHead', () => {
  it('reads the header, the metadata and the tensor index', () => {
    const { tensors, dataBytes } = layout([
      { name: 'a.weight', dims: [4, 8], bytes: 64 },
      { name: 'b.weight', dims: [16], bytes: 32 },
    ]);
    const head = encodeHead({
      metadata: [
        ['general.architecture', str('llama')],
        ['llama.block_count', u32(2)],
        ['big', u64(2n ** 40n)],
        ['negative', { type: 'i64', value: -5n }],
        ['byte', { type: 'u8', value: 200 }],
        ['small', { type: 'i16', value: -300 }],
        ['ratio', { type: 'f32', value: 0.5 }],
        ['precise', { type: 'f64', value: 1e-9 }],
        ['flag', { type: 'bool', value: 1 }],
        ['heads', { type: 'array', of: 'u32', values: [4, 8, 16] }],
        ['tokens', { type: 'array', of: 'string', values: ['<s>', '</s>', 'hello'] }],
        ['scores', { type: 'array', of: 'f32', values: [0.1, 0.2] }],
      ],
      tensors,
    });
    const parsed = parseGgufHead(head, head.byteLength + dataBytes);

    expect(parsed.version).toBe(3);
    expect(parsed.metadataCount).toBe(12);
    expect(Object.fromEntries(parsed.metadata)).toEqual({
      'general.architecture': 'llama',
      'llama.block_count': 2,
      big: 2 ** 40,
      negative: -5,
      byte: 200,
      small: -300,
      ratio: 0.5,
      precise: 1e-9,
      flag: true,
      heads: [4, 8, 16],
    });
    expect([...parsed.skipped].sort()).toEqual(['scores', 'tokens']);
    expect(parsed.alignment).toBe(32);
    expect(parsed.dataOffset).toBe(head.byteLength);
    expect(parsed.dataBytes).toBe(96);
    expect(parsed.tensors).toEqual([
      { name: 'a.weight', dimensions: [4, 8], elements: 32, type: 1, offset: 0, bytes: 64 },
      { name: 'b.weight', dimensions: [16], elements: 16, type: 1, offset: 64, bytes: 32 },
    ]);
  });

  it('reads version 2 and a custom alignment', () => {
    const head = encodeHead({
      version: 2,
      alignment: 64,
      metadata: [['general.alignment', u32(64)]],
      tensors: [{ name: 'a', dims: [32], type: 1, offset: 0 }],
    });
    const parsed = parseGgufHead(head, head.byteLength + 64);
    expect(parsed).toMatchObject({ version: 2, alignment: 64, dataBytes: 64 });
    expect(parsed.dataOffset % 64).toBe(0);
  });

  it('keeps a short string and skips a long one and a long integer array', () => {
    const long = 'x'.repeat(DEFAULT_LIMITS.maxKeptStringBytes + 1);
    const head = encodeHead({
      metadata: [
        ['template', str(long)],
        ['name', str('kept')],
        ['ids', { type: 'array', of: 'i32', values: Array.from({ length: 5000 }, (_, i) => i) }],
      ],
    });
    const parsed = parseGgufHead(head);
    expect([...parsed.metadata.keys()]).toEqual(['name']);
    expect([...parsed.skipped].sort()).toEqual(['ids', 'template']);
  });

  it('sizes a tensor of an unknown type from the offset of the next one', () => {
    const head = encodeHead({
      tensors: [
        { name: 'new-type', dims: [1000], type: 99, offset: 0 },
        { name: 'f16', dims: [16], type: 1, offset: 960 },
      ],
    });
    const parsed = parseGgufHead(head, head.byteLength + 992);
    expect(parsed.tensors.map((tensor) => tensor.bytes)).toEqual([960, 32]);
  });

  it('asks for more bytes when the head is longer than the buffer and the file has them', () => {
    const { spec, dataBytes } = syntheticMoe();
    const head = encodeHead(spec);
    for (const have of [0, 3, 4, 23, 24, 100, head.byteLength - 33]) {
      const attempt = () => parseGgufHead(head.subarray(0, have), head.byteLength + dataBytes);
      expect(attempt, String(have)).toThrow(MoreBytesNeeded);
    }
    expect(() => parseGgufHead(head, head.byteLength + dataBytes)).not.toThrow();
  });
});

describe('a file that is cut short', () => {
  it('is rejected as truncated at every length of its head', () => {
    const { spec } = syntheticMoe();
    const head = encodeHead(spec);
    for (let length = 0; length < head.byteLength; length += 1) {
      expect(rejection(head.subarray(0, length)), `cut at ${length}`).toBe('truncated');
    }
  });

  it('is rejected when the tensor data ends early', () => {
    const { spec, dataBytes } = syntheticMoe();
    expect(reject(spec, dataBytes)).toBe('accepted');
    expect(reject(spec, dataBytes - 1)).toBe('truncated');
    expect(reject(spec, 0)).toBe('truncated');
    expect(messageOf(spec, dataBytes - 1)).toContain('the file ends before the data of tensor');
  });

  it('is rejected when a string or an array is longer than the rest of the file', () => {
    const tooLong = new Uint8Array(8);
    new DataView(tooLong.buffer).setBigUint64(0, 1_000_000n, true);
    expect(reject({ metadata: [['k', { type: 'raw', id: 8, bytes: tooLong }]] })).toBe('truncated');

    const array = new Uint8Array(12);
    new DataView(array.buffer).setUint32(0, 4, true);
    new DataView(array.buffer).setBigUint64(4, 1_000_000n, true);
    expect(reject({ metadata: [['k', { type: 'raw', id: 9, bytes: array }]] })).toBe('truncated');
  });
});

describe('a file that announces more than it holds', () => {
  it('is rejected for a tensor or metadata count above the limit, before any loop', () => {
    expect(reject({ tensorCount: 2n ** 40n })).toBe('limit');
    expect(reject({ metadataCount: 1_000_000_000 })).toBe('limit');
    expect(reject({ tensorCount: 2n ** 63n })).toBe('limit');
    expect(reject({ metadataCount: 2n ** 64n - 1n })).toBe('limit');
    expect(messageOf({ tensorCount: 2n ** 40n })).toBe(
      `tensor count: ${2 ** 40}, more than ${DEFAULT_LIMITS.maxTensorCount}`,
    );
  });

  it('is rejected for a count inside the limit that the file cannot hold', () => {
    expect(reject({ tensorCount: 50_000 })).toBe('truncated');
    expect(reject({ metadataCount: 5000 })).toBe('truncated');
  });

  it('is rejected for an array, a key, a name or a shape above the limit', () => {
    const array = new Uint8Array(12);
    new DataView(array.buffer).setUint32(0, 0, true);
    new DataView(array.buffer).setBigUint64(4, 2n ** 60n, true);
    expect(reject({ metadata: [['k', { type: 'raw', id: 9, bytes: array }]] })).toBe('limit');

    expect(reject({ metadata: [['k'.repeat(65_536), u32(1)]] })).toBe('limit');
    expect(reject({ tensors: [{ name: 'n'.repeat(65), dims: [1], type: 1, offset: 0 }] })).toBe(
      'limit',
    );
    expect(reject({ tensors: [{ name: 'a', dims: [1, 1, 1, 1, 1], type: 1, offset: 0 }] })).toBe(
      'limit',
    );
    expect(reject({ tensors: [{ name: 'a', dims: [2 ** 40, 2 ** 40], type: 1, offset: 0 }] })).toBe(
      'limit',
    );
    expect(reject({ tensors: [{ name: 'a', dims: [2n ** 60n], type: 1, offset: 0 }] })).toBe(
      'limit',
    );
    expect(reject({ metadata: [['k', u64(2n ** 60n)]] })).toBe('limit');
  });

  it('is rejected for arrays nested deeper than the limit', () => {
    // Five arrays, each holding one array; the innermost holds no element.
    const nested = new Uint8Array(12 * 5);
    const view = new DataView(nested.buffer);
    for (let level = 0; level < 5; level += 1) {
      view.setUint32(level * 12, level === 4 ? 0 : 9, true);
      view.setBigUint64(level * 12 + 4, level === 4 ? 0n : 1n, true);
    }
    expect(reject({ metadata: [['k', { type: 'raw', id: 9, bytes: nested }]] })).toBe('limit');
    expect(reject({ metadata: [['k', { type: 'raw', id: 9, bytes: nested.subarray(24) }]] })).toBe(
      'accepted',
    );
  });
});

describe('a file that is not GGUF as this reader reads it', () => {
  it('is rejected for a wrong magic', () => {
    expect(reject({ magic: 'GGML' })).toBe('bad-magic');
    expect(reject({ magic: 'ggUF' })).toBe('bad-magic');
    expect(rejection(new TextEncoder().encode('PK\u0003\u0004 not a model at all'))).toBe(
      'bad-magic',
    );
    expect(messageOf({ magic: 'GGML' })).toBe('not a GGUF file: it does not start with "GGUF"');
  });

  it('is rejected for a version it does not read and for the other byte order', () => {
    expect(reject({ version: 1 })).toBe('unsupported-version');
    expect(reject({ version: 4 })).toBe('unsupported-version');
    expect(messageOf({ version: 1 })).toBe('GGUF version 1 is not supported (supported: 2, 3)');
    expect(messageOf({ version: 0x03000000 })).toBe('big-endian GGUF files are not supported');
  });

  it('is rejected for values the format does not allow', () => {
    const one = (byte: number) => new Uint8Array([byte]);
    expect(reject({ metadata: [['k', { type: 'raw', id: 7, bytes: one(2) }]] })).toBe('malformed');
    expect(reject({ metadata: [['k', { type: 'raw', id: 13, bytes: one(0) }]] })).toBe('malformed');
    const oddArray = new Uint8Array(12);
    new DataView(oddArray.buffer).setUint32(0, 77, true);
    expect(reject({ metadata: [['k', { type: 'raw', id: 9, bytes: oddArray }]] })).toBe(
      'malformed',
    );
    expect(reject({ metadata: [['', u32(1)]] })).toBe('malformed');
    expect(
      reject({
        metadata: [
          ['same', u32(1)],
          ['same', u32(2)],
        ],
      }),
    ).toBe('malformed');
    for (const alignment of [0, 12, 31]) {
      expect(reject({ metadata: [['general.alignment', u32(alignment)]] }), String(alignment)).toBe(
        'malformed',
      );
    }
    expect(reject({ metadata: [['general.alignment', str('32')]] })).toBe('malformed');
  });

  it('is rejected for tensors that contradict each other', () => {
    const tensor = (name: string, offset: number, dims = [16]) => ({ name, dims, type: 1, offset });
    expect(reject({ tensors: [tensor('a', 0), tensor('a', 32)] }, 64)).toBe('malformed');
    expect(reject({ tensors: [tensor('a', 8)] }, 64)).toBe('malformed');
    // Two F16 tensors of 64 bytes, the second starting inside the first.
    expect(reject({ tensors: [tensor('a', 0, [32]), tensor('b', 32, [32])] }, 96)).toBe(
      'malformed',
    );
    expect(
      reject(
        {
          tensors: [
            { name: 'a', dims: [10], type: 99, offset: 0 },
            { name: 'b', dims: [10], type: 99, offset: 0 },
          ],
        },
        64,
      ),
    ).toBe('malformed');
    expect(reject({ tensors: [tensor('a', 320)] }, 64)).toBe('truncated');
    // A tensor of an unknown type that starts where the file ends has no data at all.
    expect(reject({ tensors: [{ name: 'a', dims: [10], type: 99, offset: 64 }] }, 64)).toBe(
      'truncated',
    );
  });
});

describe('tensorDataBytes', () => {
  it('gives the size of the types whose layout it knows and null for the rest', () => {
    expect(tensorDataBytes(0, 10)).toBe(40);
    expect(tensorDataBytes(1, 10)).toBe(20);
    expect(tensorDataBytes(12, 256)).toBe(144);
    expect(tensorDataBytes(12, 257)).toBe(288);
    expect(tensorDataBytes(8, 64)).toBe(68);
    expect(tensorDataBytes(99, 10)).toBeNull();
    expect(tensorDataBytes(0, 0)).toBe(0);
  });
});
