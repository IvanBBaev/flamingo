import { memoryBreakdownSchema, type GgufSummary, type MemoryBreakdown } from '@memfit/contracts';
import { GgufError } from './errors.ts';

/**
 * Version of the formulas below. It changes whenever a formula or a constant changes, so
 * two breakdowns with the same rule are always comparable.
 */
export const ESTIMATE_RULE = 'gguf-estimate/1';

/** Bytes of one KV element in f16, the engines' default KV type. */
export const KV_ELEMENT_BYTES_F16 = 2;

/**
 * The compute allowance. The buffers an engine allocates for one batch are not in the GGUF
 * file and differ between engines and flags, so this is an allowance and not a model of any
 * engine: `COMPUTE_FLOATS_PER_VALUE` float32 values for every embedding dimension of every
 * token of one batch of `COMPUTE_BATCH_TOKENS` tokens. Both constants are provisional until
 * measured rows replace them (the K1 runs); a change raises `ESTIMATE_RULE`.
 */
export const COMPUTE_BATCH_TOKENS = 2048;
export const COMPUTE_FLOATS_PER_VALUE = 16;
const FLOAT32_BYTES = 4;

export type MemoryBreakdownOptions = {
  /** Bytes per KV element; default f16. */
  readonly kvElementBytes?: number;
};

/**
 * Estimates the memory a model needs at a context of `contextTokens` tokens, from its
 * summary alone (`gguf-estimate/1`):
 *
 * - weights: all tensor data of the file;
 * - experts: the expert tensors, the part of the weights a mixture-of-experts model does
 *   not touch for every token;
 * - KV cache: one key and one value vector per layer, KV head and token of the context;
 * - compute: the allowance described at `COMPUTE_BATCH_TOKENS`.
 *
 * It is an estimate for one sequence and never a measurement.
 */
export function memoryBreakdown(
  summary: GgufSummary,
  contextTokens: number,
  options: MemoryBreakdownOptions = {},
): MemoryBreakdown {
  if (!Number.isSafeInteger(contextTokens) || contextTokens <= 0) {
    throw new GgufError(
      'invalid-argument',
      `the context length must be a positive integer, got ${contextTokens}`,
    );
  }
  const kvElementBytes = options.kvElementBytes ?? KV_ELEMENT_BYTES_F16;
  if (!(Number.isFinite(kvElementBytes) && kvElementBytes > 0)) {
    throw new GgufError(
      'invalid-argument',
      `the KV element size must be positive, got ${kvElementBytes}`,
    );
  }
  const { attention } = summary;
  const kvBytes = Math.ceil(
    summary.layers *
      contextTokens *
      attention.headCountKv *
      (attention.keyLength + attention.valueLength) *
      kvElementBytes,
  );
  const computeBytes =
    Math.min(contextTokens, COMPUTE_BATCH_TOKENS) *
    summary.embeddingLength *
    COMPUTE_FLOATS_PER_VALUE *
    FLOAT32_BYTES;
  const weightsBytes = summary.tensorBytes;
  const totalBytes = weightsBytes + kvBytes + computeBytes;
  if (!Number.isSafeInteger(totalBytes)) {
    throw new GgufError('limit', 'the estimate is larger than this reader can count');
  }
  return memoryBreakdownSchema.parse({
    rule: ESTIMATE_RULE,
    ctx: contextTokens,
    weightsBytes,
    expertBytes: summary.experts?.bytes ?? 0,
    kvBytes,
    kvElementBytes,
    computeBytes,
    totalBytes,
  });
}
