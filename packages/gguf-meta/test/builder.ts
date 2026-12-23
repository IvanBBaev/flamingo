// A GGUF encoder for tests: it writes whatever it is told, including files that lie about
// their counts. No weights: the tensor data of a built file is a hole.
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCALAR = {
  u8: [0, 1],
  i8: [1, 1],
  u16: [2, 2],
  i16: [3, 2],
  u32: [4, 4],
  i32: [5, 4],
  f32: [6, 4],
  bool: [7, 1],
  u64: [10, 8],
  i64: [11, 8],
  f64: [12, 8],
} as const;
type ScalarName = keyof typeof SCALAR;

export type Value =
  | { readonly type: ScalarName; readonly value: number | bigint }
  | { readonly type: 'string'; readonly value: string }
  | {
      readonly type: 'array';
      readonly of: ScalarName | 'string';
      readonly values: readonly (number | string)[];
    }
  /** Already encoded: a type id and the bytes of the value. */
  | { readonly type: 'raw'; readonly id: number; readonly bytes: Uint8Array };

export type TensorSpec = {
  readonly name: string;
  readonly dims: readonly (number | bigint)[];
  /** `ggml_type`; 1 is F16. */
  readonly type: number;
  readonly offset: number | bigint;
};

export type HeadSpec = {
  readonly magic?: string;
  readonly version?: number;
  readonly metadata?: readonly (readonly [string, Value])[];
  readonly tensors?: readonly TensorSpec[];
  /** Counts written into the header when they should differ from the real ones. */
  readonly metadataCount?: number | bigint;
  readonly tensorCount?: number | bigint;
  readonly alignment?: number;
};

class Writer {
  private readonly parts: Uint8Array[] = [];
  length = 0;

  push(bytes: Uint8Array): void {
    this.parts.push(bytes);
    this.length += bytes.byteLength;
  }

  number(value: number | bigint, bytes: number, kind: 'uint' | 'int' | 'float' = 'uint'): void {
    const out = new Uint8Array(bytes);
    const view = new DataView(out.buffer);
    if (kind === 'float') {
      if (bytes === 4) view.setFloat32(0, Number(value), true);
      else view.setFloat64(0, Number(value), true);
    } else if (bytes === 8) {
      if (kind === 'int') view.setBigInt64(0, BigInt(value), true);
      else view.setBigUint64(0, BigInt(value), true);
    } else if (bytes === 4) {
      if (kind === 'int') view.setInt32(0, Number(value), true);
      else view.setUint32(0, Number(value), true);
    } else if (bytes === 2) {
      if (kind === 'int') view.setInt16(0, Number(value), true);
      else view.setUint16(0, Number(value), true);
    } else if (kind === 'int') view.setInt8(0, Number(value));
    else view.setUint8(0, Number(value));
    this.push(out);
  }

  string(value: string): void {
    const bytes = new TextEncoder().encode(value);
    this.number(bytes.byteLength, 8);
    this.push(bytes);
  }

  scalar(type: ScalarName, value: number | bigint): void {
    const [, bytes] = SCALAR[type];
    const kind = type.startsWith('f') ? 'float' : type.startsWith('i') ? 'int' : 'uint';
    this.number(value, bytes, kind);
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const part of this.parts) {
      out.set(part, offset);
      offset += part.byteLength;
    }
    return out;
  }
}

/** The bytes of a GGUF file up to the tensor data, padded to the alignment. */
export function encodeHead(spec: HeadSpec = {}): Uint8Array {
  const metadata = spec.metadata ?? [];
  const tensors = spec.tensors ?? [];
  const writer = new Writer();
  writer.push(new TextEncoder().encode(spec.magic ?? 'GGUF'));
  writer.number(spec.version ?? 3, 4);
  writer.number(spec.tensorCount ?? tensors.length, 8);
  writer.number(spec.metadataCount ?? metadata.length, 8);
  for (const [key, value] of metadata) {
    writer.string(key);
    if (value.type === 'raw') {
      writer.number(value.id, 4);
      writer.push(value.bytes);
    } else if (value.type === 'string') {
      writer.number(8, 4);
      writer.string(value.value);
    } else if (value.type === 'array') {
      writer.number(9, 4);
      writer.number(value.of === 'string' ? 8 : SCALAR[value.of][0], 4);
      writer.number(value.values.length, 8);
      for (const element of value.values) {
        if (value.of === 'string') writer.string(String(element));
        else writer.scalar(value.of, Number(element));
      }
    } else {
      writer.number(SCALAR[value.type][0], 4);
      writer.scalar(value.type, value.value);
    }
  }
  for (const tensor of tensors) {
    writer.string(tensor.name);
    writer.number(tensor.dims.length, 4);
    for (const dim of tensor.dims) writer.number(dim, 8);
    writer.number(tensor.type, 4);
    writer.number(tensor.offset, 8);
  }
  const alignment = spec.alignment ?? 32;
  writer.push(new Uint8Array((alignment - (writer.length % alignment)) % alignment));
  return writer.bytes();
}

export const u32 = (value: number): Value => ({ type: 'u32', value });
export const u64 = (value: number | bigint): Value => ({ type: 'u64', value });
export const str = (value: string): Value => ({ type: 'string', value });

/** Tensors laid out one after the other, each of `bytes` bytes (a multiple of 32). */
export function layout(
  tensors: readonly { name: string; dims: readonly number[]; type?: number; bytes: number }[],
): { tensors: TensorSpec[]; dataBytes: number } {
  let offset = 0;
  const placed = tensors.map((tensor) => {
    const at = offset;
    offset += tensor.bytes;
    return { name: tensor.name, dims: tensor.dims, type: tensor.type ?? 1, offset: at };
  });
  return { tensors: placed, dataBytes: offset };
}

/**
 * A synthetic mixture-of-experts model in F16: 2 layers, 4 experts of which 2 are used per
 * token, embedding 64, 8 attention heads, 2 KV heads. Every tensor size is a multiple of 32.
 *
 * tensor data: 2 x 12800 (token_embd, output) + 2 layers x (8192 attn_q + 512 router +
 * 3 x 65536 experts) = 436224 bytes, of which the experts are 2 x 3 x 65536 = 393216.
 */
export function syntheticMoe(overrides: readonly (readonly [string, Value])[] = []): {
  spec: HeadSpec;
  dataBytes: number;
} {
  const block = (layer: number) => [
    { name: `blk.${layer}.attn_q.weight`, dims: [64, 64], bytes: 8192 },
    { name: `blk.${layer}.ffn_gate_inp.weight`, dims: [64, 4], bytes: 512 },
    { name: `blk.${layer}.ffn_gate_exps.weight`, dims: [64, 128, 4], bytes: 65_536 },
    { name: `blk.${layer}.ffn_up_exps.weight`, dims: [64, 128, 4], bytes: 65_536 },
    { name: `blk.${layer}.ffn_down_exps.weight`, dims: [128, 64, 4], bytes: 65_536 },
  ];
  const { tensors, dataBytes } = layout([
    { name: 'token_embd.weight', dims: [64, 100], bytes: 12_800 },
    ...block(0),
    ...block(1),
    { name: 'output.weight', dims: [64, 100], bytes: 12_800 },
  ]);
  const base: (readonly [string, Value])[] = [
    ['general.architecture', str('synthmoe')],
    ['general.name', str('Synthetic MoE')],
    ['general.file_type', u32(1)],
    ['synthmoe.context_length', u32(8192)],
    ['synthmoe.embedding_length', u32(64)],
    ['synthmoe.block_count', u32(2)],
    ['synthmoe.attention.head_count', u32(8)],
    ['synthmoe.attention.head_count_kv', u32(2)],
    ['synthmoe.expert_count', u32(4)],
    ['synthmoe.expert_used_count', u32(2)],
  ];
  const replaced = new Map(overrides);
  const metadata = [
    ...base.filter(([key]) => !replaced.has(key)),
    ...overrides.filter(([, value]) => !(value.type === 'raw' && value.id === -1)),
  ];
  return { spec: { metadata, tensors }, dataBytes };
}

/** Marks a key of `syntheticMoe` as absent. */
export const absent: Value = { type: 'raw', id: -1, bytes: new Uint8Array(0) };

const dirs: string[] = [];

/** Writes `head` followed by a hole of `dataBytes` bytes and returns the path. */
export async function writeModel(head: Uint8Array, dataBytes: number): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'memfit-gguf-'));
  dirs.push(dir);
  const path = join(dir, 'model.gguf');
  const file = await open(path, 'w');
  try {
    await file.write(head);
    await file.truncate(head.byteLength + dataBytes);
  } finally {
    await file.close();
  }
  return path;
}

export async function removeModels(): Promise<void> {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
}
