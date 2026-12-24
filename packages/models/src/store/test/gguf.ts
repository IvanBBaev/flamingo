function u32(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

function u64(value: number): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
}

function text(value: string): Buffer {
  const bytes = Buffer.from(value);
  return Buffer.concat([u64(bytes.length), bytes]);
}

/** A valid GGUF file of a few hundred bytes: metadata of a Q4_K_M model and no tensors. */
export function tinyGguf(name = 'Tiny'): Buffer {
  const metadata: readonly (readonly [string, string | number])[] = [
    ['general.architecture', 'llama'],
    ['general.name', name],
    ['general.file_type', 15],
    ['llama.context_length', 512],
    ['llama.embedding_length', 64],
    ['llama.block_count', 2],
    ['llama.attention.head_count', 4],
  ];
  const head = Buffer.concat([
    Buffer.from('GGUF'),
    u32(3),
    u64(0),
    u64(metadata.length),
    ...metadata.flatMap(([key, value]) =>
      typeof value === 'number'
        ? [text(key), u32(4), u32(value)]
        : [text(key), u32(8), text(value)],
    ),
  ]);
  return Buffer.concat([head, Buffer.alloc((32 - (head.length % 32)) % 32)]);
}
