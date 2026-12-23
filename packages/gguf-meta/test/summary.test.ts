import { describe, expect, it } from 'vitest';
import { ggufSummarySchema, memoryBreakdownSchema } from '@memfit/contracts';
import {
  COMPUTE_BATCH_TOKENS,
  ESTIMATE_RULE,
  EXPERT_TENSOR,
  GgufError,
  memoryBreakdown,
  parseGgufHead,
  summarize,
  type GgufErrorCode,
} from '../src/index.ts';
import { absent, encodeHead, layout, str, syntheticMoe, u32, u64, type Value } from './builder.ts';

function summaryOf(overrides: readonly (readonly [string, Value])[] = []) {
  const { spec, dataBytes } = syntheticMoe(overrides);
  const head = encodeHead(spec);
  const fileBytes = head.byteLength + dataBytes;
  return summarize(parseGgufHead(head, fileBytes), fileBytes);
}

function codeOf(overrides: readonly (readonly [string, Value])[]): GgufErrorCode | 'accepted' {
  try {
    summaryOf(overrides);
    return 'accepted';
  } catch (error) {
    if (!(error instanceof GgufError)) throw error;
    return error.code;
  }
}

describe('summarize', () => {
  it('summarizes the synthetic mixture-of-experts model', () => {
    const { spec, dataBytes } = syntheticMoe();
    const head = encodeHead(spec);
    const summary = summaryOf();
    expect(summary).toEqual({
      formatVersion: 3,
      fileBytes: head.byteLength + dataBytes,
      architecture: 'synthmoe',
      name: 'Synthetic MoE',
      quantisation: 'F16',
      tensorCount: 12,
      // 2 x 6400 + 2 layers x (4096 + 256 + 3 x 32768) elements, two bytes each.
      parameterCount: 218_112,
      tensorBytes: 436_224,
      trainedContext: 8192,
      layers: 2,
      embeddingLength: 64,
      // Key and value length default to embedding / heads = 64 / 8.
      attention: { headCount: 8, headCountKv: 2, keyLength: 8, valueLength: 8 },
      // 2 layers x 3 expert tensors x 65536 bytes; the router is not an expert tensor.
      experts: { count: 4, usedPerToken: 2, bytes: 393_216 },
    });
    expect(ggufSummarySchema.parse(summary)).toEqual(summary);
  });

  it('gives the expected breakdown for the synthetic model (AC 3)', () => {
    const summary = summaryOf();
    const at4k = memoryBreakdown(summary, 4096);
    expect(at4k).toEqual({
      rule: ESTIMATE_RULE,
      ctx: 4096,
      weightsBytes: 436_224,
      expertBytes: 393_216,
      // 2 layers x 4096 tokens x 2 KV heads x (8 + 8) values x 2 bytes.
      kvBytes: 524_288,
      kvElementBytes: 2,
      // One batch of 2048 tokens x 64 dimensions x 16 float32 values.
      computeBytes: 8_388_608,
      totalBytes: 9_349_120,
    });
    expect(memoryBreakdownSchema.parse(at4k)).toEqual(at4k);

    // A context shorter than a batch: both the KV cache and the allowance shrink.
    expect(memoryBreakdown(summary, 1024)).toMatchObject({
      kvBytes: 131_072,
      computeBytes: 4_194_304,
      totalBytes: 4_761_600,
    });
  });

  it('reports a dense model without experts', () => {
    const dense = summaryOf([
      ['synthmoe.expert_count', absent],
      ['synthmoe.expert_used_count', absent],
    ]);
    expect(dense.experts).toBeNull();
    expect(memoryBreakdown(dense, 4096).expertBytes).toBe(0);
    expect(summaryOf([['synthmoe.expert_count', u32(1)]]).experts).toBeNull();
    expect(summaryOf([['synthmoe.expert_count', u32(0)]]).experts).toBeNull();
    expect(codeOf([['synthmoe.expert_count', { type: 'i32', value: -4 }]])).toBe('malformed');
  });

  it('takes the defaults the format gives when a key is absent', () => {
    const summary = summaryOf([
      ['synthmoe.attention.head_count_kv', absent],
      ['general.name', absent],
      ['general.file_type', absent],
    ]);
    expect(summary.attention).toEqual({
      headCount: 8,
      headCountKv: 8,
      keyLength: 8,
      valueLength: 8,
    });
    expect(summary.name).toBeNull();
    expect(summary.quantisation).toBeNull();
  });

  it('reads the key and value length a file names, in either integer width', () => {
    const summary = summaryOf([
      ['synthmoe.attention.key_length', u32(16)],
      ['synthmoe.attention.value_length', u64(12)],
      ['synthmoe.context_length', u64(32_768)],
    ]);
    expect(summary.attention).toMatchObject({ keyLength: 16, valueLength: 12 });
    expect(summary.trainedContext).toBe(32_768);
    // 2 layers x 1000 tokens x 2 KV heads x (16 + 12) values x 2 bytes.
    expect(memoryBreakdown(summary, 1000).kvBytes).toBe(224_000);
  });

  it('takes the largest value of a per-layer head count', () => {
    const summary = summaryOf([
      ['synthmoe.attention.head_count', { type: 'array', of: 'u32', values: [4, 8] }],
      ['synthmoe.attention.head_count_kv', { type: 'array', of: 'u32', values: [1, 2] }],
    ]);
    expect(summary.attention).toMatchObject({ headCount: 8, headCountKv: 2 });
  });

  it('names the quantisation only for a file type the specification lists', () => {
    expect(summaryOf([['general.file_type', u32(15)]]).quantisation).toBe('Q4_K_M');
    expect(summaryOf([['general.file_type', u32(7)]]).quantisation).toBe('Q8_0');
    expect(summaryOf([['general.file_type', u32(5)]]).quantisation).toBeNull();
    expect(summaryOf([['general.file_type', u32(999)]]).quantisation).toBeNull();
  });

  it('rejects a file without a key the summary needs', () => {
    for (const key of [
      'general.architecture',
      'synthmoe.context_length',
      'synthmoe.embedding_length',
      'synthmoe.block_count',
      'synthmoe.attention.head_count',
      'synthmoe.expert_used_count',
    ]) {
      expect(codeOf([[key, absent]]), key).toBe('missing-key');
    }
    expect(codeOf([['synthmoe.block_count', str('two')]])).toBe('missing-key');
    expect(codeOf([['synthmoe.block_count', { type: 'f32', value: 2.5 }]])).toBe('missing-key');
  });

  it('rejects values that contradict each other', () => {
    expect(codeOf([['synthmoe.block_count', u32(0)]])).toBe('malformed');
    expect(codeOf([['synthmoe.attention.head_count', u32(128)]])).toBe('malformed');
    expect(codeOf([['synthmoe.attention.head_count_kv', u32(16)]])).toBe('malformed');
    expect(codeOf([['synthmoe.expert_used_count', u32(8)]])).toBe('malformed');
    expect(codeOf([['synthmoe.context_length', { type: 'i32', value: -1 }]])).toBe('malformed');
  });

  it('counts the bytes of an expert tensor of an unknown type from the tensor index', () => {
    const { tensors, dataBytes } = layout([
      { name: 'blk.0.ffn_up_exps.weight', dims: [1000], type: 99, bytes: 640 },
      { name: 'blk.0.attn_q.weight', dims: [16], bytes: 32 },
    ]);
    const head = encodeHead({
      metadata: [
        ['general.architecture', str('x')],
        ['x.context_length', u32(512)],
        ['x.embedding_length', u32(16)],
        ['x.block_count', u32(1)],
        ['x.attention.head_count', u32(2)],
        ['x.expert_count', u32(2)],
        ['x.expert_used_count', u32(1)],
      ],
      tensors,
    });
    const fileBytes = head.byteLength + dataBytes;
    expect(summarize(parseGgufHead(head, fileBytes), fileBytes).experts).toEqual({
      count: 2,
      usedPerToken: 1,
      bytes: 640,
    });
  });
});

describe('EXPERT_TENSOR', () => {
  it('matches the expert matrices in both spellings and nothing else', () => {
    for (const name of [
      'blk.0.ffn_gate_exps.weight',
      'blk.11.ffn_up_exps.weight',
      'blk.3.ffn_down_exps.weight',
      'blk.3.ffn_down_exp.weight',
      'ffn_gate_exp',
    ]) {
      expect(EXPERT_TENSOR.test(name), name).toBe(true);
    }
    for (const name of [
      'blk.0.ffn_gate_inp.weight',
      'blk.0.ffn_gate.weight',
      'blk.0.ffn_up.weight',
      'blk.0.attn_q.weight',
      'blk.0.ffn_gate_expsx.weight',
      'xffn_gate_exps.weight',
    ]) {
      expect(EXPERT_TENSOR.test(name), name).toBe(false);
    }
  });
});

describe('memoryBreakdown', () => {
  const summary = summaryOf();

  it('caps the compute allowance at one batch and grows the KV cache with the context', () => {
    const small = memoryBreakdown(summary, COMPUTE_BATCH_TOKENS);
    const large = memoryBreakdown(summary, COMPUTE_BATCH_TOKENS * 16);
    expect(large.computeBytes).toBe(small.computeBytes);
    expect(large.kvBytes).toBe(small.kvBytes * 16);
    expect(large.weightsBytes).toBe(small.weightsBytes);
    expect(large.totalBytes).toBe(large.weightsBytes + large.kvBytes + large.computeBytes);
  });

  it('scales the KV cache with the element size asked for', () => {
    const f16 = memoryBreakdown(summary, 4096);
    const q8 = memoryBreakdown(summary, 4096, { kvElementBytes: 1.0625 });
    expect(q8.kvElementBytes).toBe(1.0625);
    expect(q8.kvBytes).toBe(Math.ceil((f16.kvBytes * 1.0625) / 2));
  });

  it('refuses a context or an element size that is not a positive number', () => {
    for (const ctx of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => memoryBreakdown(summary, ctx), String(ctx)).toThrow(GgufError);
    }
    for (const kvElementBytes of [0, -2, Number.NaN]) {
      expect(() => memoryBreakdown(summary, 4096, { kvElementBytes })).toThrow(GgufError);
    }
    try {
      memoryBreakdown(summary, 0);
    } catch (error) {
      expect((error as GgufError).code).toBe('invalid-argument');
    }
  });
});
