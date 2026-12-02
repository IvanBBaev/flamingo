// A filler GGUF for the ballast (ADR 0002 §4): a tiny llama-architecture model whose zeroed
// weights add up to a requested size, so `llama-server --mlock` loads and wires exactly that
// much memory. Pure encoder plus one writer; no weights from any real model.
import { open, unlink } from 'node:fs/promises';

const ALIGNMENT = 32;
const GGUF_VERSION = 3;

/** GGUF metadata value types (the subset the filler uses). */
const ValueType = { U32: 4, I32: 5, F32: 6, String: 8, Array: 9 } as const;
type ValueType = (typeof ValueType)[keyof typeof ValueType];

/** GGML tensor types (the subset the filler uses). */
const TensorType = { F32: 0, F16: 1 } as const;
type TensorType = (typeof TensorType)[keyof typeof TensorType];

/** Shape knobs of the filler model. Defaults keep every tensor aligned and every layer ≤ 96 MiB. */
export type FillerShape = {
  /** Embedding width; a multiple of 16 so every tensor size is a multiple of 32 bytes. */
  readonly embedding: number;
  readonly heads: number;
  readonly kvHeads: number;
  /** Upper bound of the feed-forward width per layer. */
  readonly maxFeedForward: number;
  readonly contextLength: number;
};

export const DEFAULT_FILLER_SHAPE: FillerShape = {
  embedding: 1024,
  heads: 8,
  kvHeads: 1,
  maxFeedForward: 16_384,
  contextLength: 4096,
};

/** `<unk>`, `<s>`, `</s>` and the 256 byte tokens of a llama (SentencePiece) vocabulary. */
const VOCAB = [
  '<unk>',
  '<s>',
  '</s>',
  ...Array.from({ length: 256 }, (_, byte) => byteToken(byte)),
];
/** llama token types: 2 unknown, 3 control, 6 byte. */
const TOKEN_TYPES = [2, 3, 3, ...Array.from({ length: 256 }, () => 6)];

function byteToken(byte: number): string {
  return `<0x${byte.toString(16).toUpperCase().padStart(2, '0')}>`;
}

type Tensor = {
  readonly name: string;
  readonly dims: readonly number[];
  readonly type: TensorType;
};

/** A planned filler: the encoded header (padded) and how many zero bytes follow it. */
export type FillerPlan = {
  readonly layers: number;
  readonly feedForward: number;
  readonly header: Uint8Array;
  readonly dataBytes: number;
  /** Header + data: the exact file size. */
  readonly totalBytes: number;
};

class Encoder {
  private readonly parts: Buffer[] = [];
  length = 0;
  /** Metadata entries written so far. */
  entries = 0;

  private push(buffer: Buffer): void {
    this.parts.push(buffer);
    this.length += buffer.length;
  }
  u32(value: number): void {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value);
    this.push(buffer);
  }
  i32(value: number): void {
    const buffer = Buffer.alloc(4);
    buffer.writeInt32LE(value);
    this.push(buffer);
  }
  f32(value: number): void {
    const buffer = Buffer.alloc(4);
    buffer.writeFloatLE(value);
    this.push(buffer);
  }
  u64(value: number): void {
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64LE(BigInt(value));
    this.push(buffer);
  }
  string(text: string): void {
    const bytes = Buffer.from(text, 'utf8');
    this.u64(bytes.length);
    this.push(bytes);
  }
  raw(bytes: Buffer): void {
    this.push(bytes);
  }
  private key(key: string): void {
    this.entries += 1;
    this.string(key);
  }
  kvU32(key: string, value: number): void {
    this.key(key);
    this.u32(ValueType.U32);
    this.u32(value);
  }
  kvF32(key: string, value: number): void {
    this.key(key);
    this.u32(ValueType.F32);
    this.f32(value);
  }
  kvString(key: string, value: string): void {
    this.key(key);
    this.u32(ValueType.String);
    this.string(value);
  }
  kvArray<T>(key: string, type: ValueType, values: readonly T[], write: (value: T) => void): void {
    this.key(key);
    this.u32(ValueType.Array);
    this.u32(type);
    this.u64(values.length);
    for (const value of values) write(value);
  }
  bytes(): Buffer {
    return Buffer.concat(this.parts, this.length);
  }
}

const alignUp = (value: number, alignment: number): number =>
  Math.ceil(value / alignment) * alignment;

function tensorBytes(tensor: Tensor): number {
  const elements = tensor.dims.reduce((product, dim) => product * dim, 1);
  return elements * (tensor.type === TensorType.F32 ? 4 : 2);
}

function checkShape(shape: FillerShape): void {
  const { embedding, heads, kvHeads, maxFeedForward, contextLength } = shape;
  const positive = [embedding, heads, kvHeads, maxFeedForward, contextLength].every(
    (value) => Number.isInteger(value) && value > 0,
  );
  if (!positive || embedding % 16 !== 0 || embedding % heads !== 0 || heads % kvHeads !== 0) {
    throw new RangeError(`invalid filler shape ${JSON.stringify(shape)}`);
  }
}

function tensors(shape: FillerShape, layers: number, feedForward: number): Tensor[] {
  const e = shape.embedding;
  const kv = (e / shape.heads) * shape.kvHeads;
  const list: Tensor[] = [
    // GGUF dims are innermost first: [n_embd, n_vocab] is an n_vocab × n_embd matrix.
    { name: 'token_embd.weight', dims: [e, VOCAB.length], type: TensorType.F16 },
    { name: 'output_norm.weight', dims: [e], type: TensorType.F32 },
  ];
  for (let i = 0; i < layers; i++) {
    const block = `blk.${i}`;
    list.push(
      { name: `${block}.attn_norm.weight`, dims: [e], type: TensorType.F32 },
      { name: `${block}.attn_q.weight`, dims: [e, e], type: TensorType.F16 },
      { name: `${block}.attn_k.weight`, dims: [e, kv], type: TensorType.F16 },
      { name: `${block}.attn_v.weight`, dims: [e, kv], type: TensorType.F16 },
      { name: `${block}.attn_output.weight`, dims: [e, e], type: TensorType.F16 },
      { name: `${block}.ffn_norm.weight`, dims: [e], type: TensorType.F32 },
      { name: `${block}.ffn_gate.weight`, dims: [e, feedForward], type: TensorType.F16 },
      { name: `${block}.ffn_down.weight`, dims: [feedForward, e], type: TensorType.F16 },
      { name: `${block}.ffn_up.weight`, dims: [e, feedForward], type: TensorType.F16 },
    );
  }
  return list;
}

/** Encodes the header (metadata + tensor index), padded to the data alignment. */
function encodeHeader(
  shape: FillerShape,
  layers: number,
  feedForward: number,
): { header: Buffer; dataBytes: number } {
  const list = tensors(shape, layers, feedForward);
  const meta = new Encoder();
  meta.kvString('general.architecture', 'llama');
  meta.kvString('general.name', 'memfit-ballast');
  meta.kvU32('general.alignment', ALIGNMENT);
  meta.kvU32('llama.context_length', shape.contextLength);
  meta.kvU32('llama.embedding_length', shape.embedding);
  meta.kvU32('llama.block_count', layers);
  meta.kvU32('llama.feed_forward_length', feedForward);
  meta.kvU32('llama.attention.head_count', shape.heads);
  meta.kvU32('llama.attention.head_count_kv', shape.kvHeads);
  meta.kvU32('llama.rope.dimension_count', shape.embedding / shape.heads);
  meta.kvF32('llama.attention.layer_norm_rms_epsilon', 1e-5);
  meta.kvString('tokenizer.ggml.model', 'llama');
  meta.kvArray('tokenizer.ggml.tokens', ValueType.String, VOCAB, (token) => meta.string(token));
  meta.kvArray('tokenizer.ggml.scores', ValueType.F32, VOCAB, () => meta.f32(0));
  meta.kvArray('tokenizer.ggml.token_type', ValueType.I32, TOKEN_TYPES, (type) => meta.i32(type));
  meta.kvU32('tokenizer.ggml.bos_token_id', 1);
  meta.kvU32('tokenizer.ggml.eos_token_id', 2);
  meta.kvU32('tokenizer.ggml.unknown_token_id', 0);
  meta.kvU32('general.file_type', 1);
  const out = new Encoder();
  out.raw(Buffer.from('GGUF', 'ascii'));
  out.u32(GGUF_VERSION);
  out.u64(list.length);
  out.u64(meta.entries);
  out.raw(meta.bytes());
  let offset = 0;
  for (const tensor of list) {
    out.string(tensor.name);
    out.u32(tensor.dims.length);
    for (const dim of tensor.dims) out.u64(dim);
    out.u32(tensor.type);
    out.u64(offset);
    offset = alignUp(offset + tensorBytes(tensor), ALIGNMENT);
  }
  const padding = alignUp(out.length, ALIGNMENT) - out.length;
  out.raw(Buffer.alloc(padding));
  return { header: out.bytes(), dataBytes: offset };
}

/** Bytes of one layer for a feed-forward width, and of the parts that do not repeat. */
function sizes(shape: FillerShape): { fixed: number; perLayer: number; perFeedForward: number } {
  const e = shape.embedding;
  const kv = (e / shape.heads) * shape.kvHeads;
  return {
    fixed: 2 * e * VOCAB.length + 4 * e,
    perLayer: 4 * e + 2 * e * e + 2 * e * kv + 2 * e * kv + 2 * e * e + 4 * e,
    perFeedForward: 3 * 2 * e,
  };
}

/**
 * Plans the largest filler of at most `targetBytes`: as many layers as needed at most
 * `maxFeedForward` wide, then the widest feed-forward that still fits. The shortfall is below
 * `layers × 6 × embedding` bytes. Returns `null` when even one minimal layer does not fit.
 */
export function planFiller(
  targetBytes: number,
  shape: FillerShape = DEFAULT_FILLER_SHAPE,
): FillerPlan | null {
  checkShape(shape);
  if (!Number.isFinite(targetBytes) || targetBytes <= 0) return null;
  const { fixed, perLayer, perFeedForward } = sizes(shape);
  const maxLayer = perLayer + perFeedForward * shape.maxFeedForward;
  const headerOf = (layers: number): number => encodeHeader(shape, layers, 1).header.length;
  let layers = Math.max(1, Math.ceil((targetBytes - fixed - headerOf(1)) / maxLayer));
  for (;;) {
    const room = targetBytes - fixed - headerOf(layers) - layers * perLayer;
    const feedForward = Math.floor(room / (layers * perFeedForward));
    if (feedForward < 1) return null;
    if (feedForward > shape.maxFeedForward) {
      layers += 1;
      continue;
    }
    const { header, dataBytes } = encodeHeader(shape, layers, feedForward);
    return { layers, feedForward, header, dataBytes, totalBytes: header.length + dataBytes };
  }
}

const CHUNK_BYTES = 8 * 1024 * 1024;

/**
 * Writes a planned filler to `path` (must not exist; created 0600): the header, then real zero
 * bytes, so the data is on disk and not a sparse hole. Checks `signal` between chunks. On any
 * error the partial file is removed before the error is rethrown.
 */
export async function writeFillerFile(
  path: string,
  plan: FillerPlan,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.write(plan.header);
    const zeros = Buffer.alloc(Math.min(CHUNK_BYTES, Math.max(plan.dataBytes, 1)));
    let left = plan.dataBytes;
    while (left > 0) {
      signal?.throwIfAborted();
      const length = Math.min(left, zeros.length);
      await handle.write(zeros, 0, length);
      left -= length;
    }
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await unlink(path).catch(() => undefined);
    throw error;
  }
}
