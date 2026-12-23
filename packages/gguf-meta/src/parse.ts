import { GgufError } from './errors.ts';
import { DEFAULT_LIMITS, type GgufLimits } from './limits.ts';

// The GGUF container as its public specification describes it: a header, metadata
// key-value pairs, a tensor index, padding, tensor data. This file reads everything before
// the tensor data and checks every length against the bytes that exist. It never reads
// tensor data.

export const GGUF_MAGIC: readonly number[] = [0x47, 0x47, 0x55, 0x46];
/** Versions with 64-bit counts and lengths. Version 1 used 32-bit ones. */
export const SUPPORTED_VERSIONS: readonly number[] = [2, 3];
/** `general.alignment` when the file names none. */
export const DEFAULT_ALIGNMENT = 32;

/** `gguf_metadata_value_type`. */
export const VALUE_TYPE = {
  UINT8: 0,
  INT8: 1,
  UINT16: 2,
  INT16: 3,
  UINT32: 4,
  INT32: 5,
  FLOAT32: 6,
  BOOL: 7,
  STRING: 8,
  ARRAY: 9,
  UINT64: 10,
  INT64: 11,
  FLOAT64: 12,
} as const;

/** Bytes of a value of each fixed-size type. */
const FIXED_BYTES: Readonly<Record<number, number>> = {
  [VALUE_TYPE.UINT8]: 1,
  [VALUE_TYPE.INT8]: 1,
  [VALUE_TYPE.UINT16]: 2,
  [VALUE_TYPE.INT16]: 2,
  [VALUE_TYPE.UINT32]: 4,
  [VALUE_TYPE.INT32]: 4,
  [VALUE_TYPE.FLOAT32]: 4,
  [VALUE_TYPE.BOOL]: 1,
  [VALUE_TYPE.UINT64]: 8,
  [VALUE_TYPE.INT64]: 8,
  [VALUE_TYPE.FLOAT64]: 8,
};

const INTEGER_TYPES: ReadonlySet<number> = new Set([
  VALUE_TYPE.UINT8,
  VALUE_TYPE.INT8,
  VALUE_TYPE.UINT16,
  VALUE_TYPE.INT16,
  VALUE_TYPE.UINT32,
  VALUE_TYPE.INT32,
  VALUE_TYPE.UINT64,
  VALUE_TYPE.INT64,
]);

/** Smallest encodings: a string is its length, a nested array its type and length. */
const MIN_STRING_BYTES = 8;
const MIN_ARRAY_BYTES = 12;
/** Key length, value type and a one-byte value. */
const MIN_PAIR_BYTES = 8 + 4 + 1;
/** Name length, dimension count, type and offset. */
const MIN_TENSOR_BYTES = 8 + 4 + 4 + 8;

/**
 * Elements per block and bytes per block of the tensor types whose layout this reader
 * knows. For a type that is not listed the size of a tensor is taken from the offset of the
 * next one.
 */
const TENSOR_BLOCKS: Readonly<Record<number, readonly [elements: number, bytes: number]>> = {
  0: [1, 4], // F32
  1: [1, 2], // F16
  2: [32, 18], // Q4_0
  3: [32, 20], // Q4_1
  6: [32, 22], // Q5_0
  7: [32, 24], // Q5_1
  8: [32, 34], // Q8_0
  10: [256, 84], // Q2_K
  11: [256, 110], // Q3_K
  12: [256, 144], // Q4_K
  13: [256, 176], // Q5_K
  14: [256, 210], // Q6_K
  15: [256, 292], // Q8_K
  24: [1, 1], // I8
  25: [1, 2], // I16
  26: [1, 4], // I32
  27: [1, 8], // I64
  28: [1, 8], // F64
  30: [1, 2], // BF16
};

/** Bytes of a tensor of `elements` elements, or `null` for a type this reader does not know. */
export function tensorDataBytes(type: number, elements: number): number | null {
  const block = TENSOR_BLOCKS[type];
  if (block === undefined) return null;
  const [perBlock, bytes] = block;
  return Math.ceil(elements / perBlock) * bytes;
}

/**
 * Thrown when the parser needs bytes after the buffer it was given and the file has them.
 * `bytes` is the smallest head size worth trying next.
 */
export class MoreBytesNeeded extends Error {
  readonly bytes: number;

  constructor(bytes: number) {
    super(`the GGUF head needs at least ${bytes} bytes`);
    this.name = 'MoreBytesNeeded';
    this.bytes = bytes;
  }
}

/** A metadata value the reader keeps: numbers, short strings, booleans, short integer arrays. */
export type GgufValue = number | string | boolean | readonly number[];

export type GgufTensor = {
  readonly name: string;
  readonly dimensions: readonly number[];
  /** Product of the dimensions. */
  readonly elements: number;
  /** `ggml_type`. */
  readonly type: number;
  /** Offset inside the tensor data. */
  readonly offset: number;
  /** Bytes from this tensor to the next one, or to the end of the file for the last. */
  readonly bytes: number;
};

/** Everything in a GGUF file before the tensor data. */
export type GgufHead = {
  readonly version: number;
  readonly metadataCount: number;
  /** The values the reader kept. A long string or array has a key in `skipped` instead. */
  readonly metadata: ReadonlyMap<string, GgufValue>;
  readonly skipped: ReadonlySet<string>;
  readonly alignment: number;
  /** Offset of the tensor data in the file. */
  readonly dataOffset: number;
  /** Size of the tensor data: the file size minus `dataOffset`. */
  readonly dataBytes: number;
  readonly tensors: readonly GgufTensor[];
};

const SKIPPED = Symbol('skipped');
const decoder = new TextDecoder('utf-8');

class Cursor {
  offset = 0;
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly fileBytes: number;

  constructor(bytes: Uint8Array, fileBytes: number) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.fileBytes = fileBytes;
  }

  get remainingInFile(): number {
    return this.fileBytes - this.offset;
  }

  /** Makes sure `count` bytes at the cursor exist in the buffer. */
  need(count: number, what: string): void {
    const end = this.offset + count;
    if (!Number.isSafeInteger(end) || end > this.fileBytes) {
      throw new GgufError(
        'truncated',
        `the file ends inside ${what} (at byte ${this.offset} of ${this.fileBytes})`,
      );
    }
    if (end > this.bytes.byteLength) throw new MoreBytesNeeded(end);
  }

  skip(count: number, what: string): void {
    this.need(count, what);
    this.offset += count;
  }

  u8(what: string): number {
    this.need(1, what);
    const value = this.view.getUint8(this.offset);
    this.offset += 1;
    return value;
  }

  u32(what: string): number {
    this.need(4, what);
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }

  /** An unsigned 64-bit value that JavaScript can count with. */
  u64(what: string): number {
    this.need(8, what);
    const value = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new GgufError('limit', `${what} is ${value}, larger than this reader can count`);
    }
    return Number(value);
  }

  /** A value of a fixed-size type as a number; 64-bit values outside ±2^53 are rejected. */
  fixed(type: number, what: string): number {
    const size = FIXED_BYTES[type];
    if (size === undefined) throw new GgufError('malformed', `${what} has no fixed-size type`);
    this.need(size, what);
    const at = this.offset;
    this.offset += size;
    switch (type) {
      case VALUE_TYPE.UINT8:
      case VALUE_TYPE.BOOL:
        return this.view.getUint8(at);
      case VALUE_TYPE.INT8:
        return this.view.getInt8(at);
      case VALUE_TYPE.UINT16:
        return this.view.getUint16(at, true);
      case VALUE_TYPE.INT16:
        return this.view.getInt16(at, true);
      case VALUE_TYPE.UINT32:
        return this.view.getUint32(at, true);
      case VALUE_TYPE.INT32:
        return this.view.getInt32(at, true);
      case VALUE_TYPE.FLOAT32:
        return this.view.getFloat32(at, true);
      case VALUE_TYPE.FLOAT64:
        return this.view.getFloat64(at, true);
      default: {
        const value =
          type === VALUE_TYPE.UINT64
            ? this.view.getBigUint64(at, true)
            : this.view.getBigInt64(at, true);
        const limit = BigInt(Number.MAX_SAFE_INTEGER);
        if (value > limit || value < -limit) {
          throw new GgufError('limit', `${what} is ${value}, larger than this reader can count`);
        }
        return Number(value);
      }
    }
  }

  /** The length of a string, checked against `maxBytes` and against the file. */
  stringLength(maxBytes: number, what: string): number {
    const length = this.u64(`the length of ${what}`);
    if (length > maxBytes) {
      throw new GgufError('limit', `${what} is ${length} bytes long, more than ${maxBytes}`);
    }
    if (length > this.remainingInFile) {
      throw new GgufError('truncated', `${what} is ${length} bytes long, more than the file has`);
    }
    return length;
  }

  string(maxBytes: number, what: string): string {
    const length = this.stringLength(maxBytes, what);
    this.need(length, what);
    const text = decoder.decode(this.bytes.subarray(this.offset, this.offset + length));
    this.offset += length;
    return text;
  }
}

/** Rejects a count that the rest of the file cannot hold, before any loop over it. */
function checkCount(cursor: Cursor, count: number, minBytes: number, max: number, what: string) {
  if (count > max) throw new GgufError('limit', `${what}: ${count}, more than ${max}`);
  if (count * minBytes > cursor.remainingInFile) {
    throw new GgufError('truncated', `${what}: ${count}, more than the file can hold`);
  }
}

function readValue(
  cursor: Cursor,
  type: number,
  limits: GgufLimits,
  depth: number,
  what: string,
): GgufValue | typeof SKIPPED {
  if (type === VALUE_TYPE.STRING) {
    const length = cursor.stringLength(Number.MAX_SAFE_INTEGER, what);
    if (length > limits.maxKeptStringBytes) {
      cursor.skip(length, what);
      return SKIPPED;
    }
    cursor.offset -= 8;
    return cursor.string(limits.maxKeptStringBytes, what);
  }
  if (type === VALUE_TYPE.BOOL) {
    const value = cursor.u8(what);
    if (value > 1) throw new GgufError('malformed', `${what} is a boolean with the value ${value}`);
    return value === 1;
  }
  if (type !== VALUE_TYPE.ARRAY) {
    if (FIXED_BYTES[type] === undefined) {
      throw new GgufError('malformed', `${what} has the unknown value type ${type}`);
    }
    return cursor.fixed(type, what);
  }

  if (depth >= limits.maxArrayDepth) {
    throw new GgufError('limit', `${what} nests arrays deeper than ${limits.maxArrayDepth}`);
  }
  const elementType = cursor.u32(`the element type of ${what}`);
  const count = cursor.u64(`the length of ${what}`);
  const fixed = FIXED_BYTES[elementType];
  if (fixed !== undefined) {
    checkCount(cursor, count, fixed, limits.maxArrayLength, `the length of ${what}`);
    if (INTEGER_TYPES.has(elementType) && count <= limits.maxKeptArrayLength) {
      return Array.from({ length: count }, () => cursor.fixed(elementType, what));
    }
    cursor.skip(count * fixed, what);
    return SKIPPED;
  }
  if (elementType === VALUE_TYPE.STRING) {
    checkCount(cursor, count, MIN_STRING_BYTES, limits.maxArrayLength, `the length of ${what}`);
    for (let i = 0; i < count; i += 1) {
      cursor.skip(cursor.stringLength(Number.MAX_SAFE_INTEGER, `an element of ${what}`), what);
    }
    return SKIPPED;
  }
  if (elementType === VALUE_TYPE.ARRAY) {
    checkCount(cursor, count, MIN_ARRAY_BYTES, limits.maxArrayLength, `the length of ${what}`);
    for (let i = 0; i < count; i += 1) {
      readValue(cursor, VALUE_TYPE.ARRAY, limits, depth + 1, what);
    }
    return SKIPPED;
  }
  throw new GgufError('malformed', `${what} has the unknown element type ${elementType}`);
}

function readVersion(cursor: Cursor): number {
  const version = cursor.u32('the version');
  if (SUPPORTED_VERSIONS.includes(version)) return version;
  // The same number read in the other byte order: a big-endian file.
  const swapped =
    ((version & 0xff) << 24) |
    ((version & 0xff00) << 8) |
    ((version >>> 8) & 0xff00) |
    (version >>> 24);
  if (SUPPORTED_VERSIONS.includes(swapped >>> 0)) {
    throw new GgufError('unsupported-version', 'big-endian GGUF files are not supported');
  }
  throw new GgufError(
    'unsupported-version',
    `GGUF version ${version} is not supported (supported: ${SUPPORTED_VERSIONS.join(', ')})`,
  );
}

function readAlignment(metadata: ReadonlyMap<string, GgufValue>): number {
  const value = metadata.get('general.alignment');
  if (value === undefined) return DEFAULT_ALIGNMENT;
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value % 8 !== 0) {
    throw new GgufError(
      'malformed',
      `general.alignment is ${String(value)}, not a positive multiple of 8`,
    );
  }
  return value;
}

/** Gives every tensor its size and rejects tensors that leave the data or overlap. */
function placeTensors(raw: readonly Omit<GgufTensor, 'bytes'>[], dataBytes: number): GgufTensor[] {
  const order = raw.map((_, index) => index).sort((a, b) => raw[a]!.offset - raw[b]!.offset);
  const sizes = new Array<number>(raw.length).fill(0);
  for (const [position, index] of order.entries()) {
    const tensor = raw[index]!;
    const nextIndex = order[position + 1];
    const end = nextIndex === undefined ? dataBytes : raw[nextIndex]!.offset;
    const known = tensorDataBytes(tensor.type, tensor.elements);
    if (tensor.offset > dataBytes || (known !== null && tensor.offset + known > dataBytes)) {
      throw new GgufError(
        'truncated',
        `the file ends before the data of tensor "${tensor.name}" (${dataBytes} bytes of tensor data)`,
      );
    }
    if (known !== null && tensor.offset + known > end) {
      throw new GgufError('malformed', `tensor "${tensor.name}" overlaps the tensor after it`);
    }
    if (known === null && tensor.elements > 0 && end === tensor.offset) {
      if (nextIndex === undefined) {
        throw new GgufError(
          'truncated',
          `the file ends before the data of tensor "${tensor.name}"`,
        );
      }
      throw new GgufError('malformed', `tensor "${tensor.name}" shares its offset with another`);
    }
    sizes[index] = end - tensor.offset;
  }
  return raw.map((tensor, index) => ({ ...tensor, bytes: sizes[index]! }));
}

/**
 * Parses the head of a GGUF file: `bytes` are the first bytes of a file of `fileBytes`
 * bytes. Throws `GgufError` for a file that is not acceptable and `MoreBytesNeeded` when
 * the head is longer than `bytes` and the file has more.
 */
export function parseGgufHead(
  bytes: Uint8Array,
  fileBytes: number = bytes.byteLength,
  limits: GgufLimits = DEFAULT_LIMITS,
): GgufHead {
  if (!Number.isSafeInteger(fileBytes) || fileBytes < bytes.byteLength) {
    throw new GgufError('invalid-argument', 'the file size is smaller than the bytes given');
  }
  const cursor = new Cursor(bytes, fileBytes);
  cursor.need(GGUF_MAGIC.length, 'the magic');
  if (GGUF_MAGIC.some((byte, index) => bytes[index] !== byte)) {
    throw new GgufError('bad-magic', 'not a GGUF file: it does not start with "GGUF"');
  }
  cursor.offset = GGUF_MAGIC.length;
  const version = readVersion(cursor);
  const tensorCount = cursor.u64('the tensor count');
  const metadataCount = cursor.u64('the metadata count');
  checkCount(cursor, metadataCount, MIN_PAIR_BYTES, limits.maxMetadataCount, 'metadata count');
  checkCount(cursor, tensorCount, MIN_TENSOR_BYTES, limits.maxTensorCount, 'tensor count');

  const metadata = new Map<string, GgufValue>();
  const skipped = new Set<string>();
  for (let i = 0; i < metadataCount; i += 1) {
    const key = cursor.string(limits.maxKeyBytes, `metadata key ${i}`);
    if (key === '') throw new GgufError('malformed', `metadata key ${i} is empty`);
    if (metadata.has(key) || skipped.has(key)) {
      throw new GgufError('malformed', `metadata key "${key}" occurs twice`);
    }
    const type = cursor.u32(`the type of "${key}"`);
    const value = readValue(cursor, type, limits, 0, `"${key}"`);
    if (value === SKIPPED) skipped.add(key);
    else metadata.set(key, value);
  }
  const alignment = readAlignment(metadata);

  const raw: Omit<GgufTensor, 'bytes'>[] = [];
  const names = new Set<string>();
  for (let i = 0; i < tensorCount; i += 1) {
    const name = cursor.string(limits.maxTensorNameBytes, `the name of tensor ${i}`);
    if (names.has(name)) throw new GgufError('malformed', `tensor "${name}" occurs twice`);
    names.add(name);
    const dimensionCount = cursor.u32(`the dimension count of tensor "${name}"`);
    if (dimensionCount > limits.maxDimensions) {
      throw new GgufError(
        'limit',
        `tensor "${name}" has ${dimensionCount} dimensions, more than ${limits.maxDimensions}`,
      );
    }
    const dimensions: number[] = [];
    let elements = 1;
    for (let d = 0; d < dimensionCount; d += 1) {
      const dimension = cursor.u64(`a dimension of tensor "${name}"`);
      dimensions.push(dimension);
      elements *= dimension;
      if (!Number.isSafeInteger(elements)) {
        throw new GgufError('limit', `tensor "${name}" has more elements than this reader counts`);
      }
    }
    const type = cursor.u32(`the type of tensor "${name}"`);
    const offset = cursor.u64(`the offset of tensor "${name}"`);
    if (offset % alignment !== 0) {
      throw new GgufError(
        'malformed',
        `the offset of tensor "${name}" (${offset}) is not a multiple of ${alignment}`,
      );
    }
    raw.push({ name, dimensions, elements, type, offset });
  }

  const dataOffset = cursor.offset + ((alignment - (cursor.offset % alignment)) % alignment);
  if (tensorCount > 0 && dataOffset > fileBytes) {
    throw new GgufError('truncated', 'the file ends before the tensor data');
  }
  const dataBytes = Math.max(0, fileBytes - dataOffset);
  return {
    version,
    metadataCount,
    metadata,
    skipped,
    alignment,
    dataOffset,
    dataBytes,
    tensors: placeTensors(raw, dataBytes),
  };
}
