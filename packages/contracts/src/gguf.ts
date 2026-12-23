import { z } from 'zod';

/** v1: frozen by W0-01a (data-contracts §1, §3.8). */
export const GGUF_CONTRACT_VERSION = 1;

const count = z.int().nonnegative();
const positive = z.int().positive();

/**
 * What memfit reads from a GGUF file without loading weights: the header, the metadata it
 * needs and the tensor index (feature F12). Sizes are bytes. Unknown fields are rejected.
 */
export const ggufSummarySchema = z
  .strictObject({
    /** GGUF container version from the header. */
    formatVersion: positive,
    /** Size of the file. */
    fileBytes: count,
    /** `general.architecture`, e.g. `qwen3moe`. */
    architecture: z.string().min(1),
    /** `general.name`; `null` when the file has none. */
    name: z.string().min(1).nullable(),
    /** Quantisation named by `general.file_type`, e.g. `Q4_K_M`; `null` when absent or unknown. */
    quantisation: z.string().min(1).nullable(),
    tensorCount: count,
    /** Sum of the element counts of all tensors. */
    parameterCount: count,
    /** Size of all tensor data. */
    tensorBytes: count,
    /** `<architecture>.context_length`: the context the model was trained for. */
    trainedContext: positive,
    /** `<architecture>.block_count`. */
    layers: positive,
    /** `<architecture>.embedding_length`. */
    embeddingLength: positive,
    attention: z.strictObject({
      /** `<architecture>.attention.head_count`. */
      headCount: positive,
      /** `<architecture>.attention.head_count_kv`; `headCount` when the file names none. */
      headCountKv: positive,
      /** Per-head key length; `embeddingLength / headCount` when the file names none. */
      keyLength: positive,
      /** Per-head value length; `embeddingLength / headCount` when the file names none. */
      valueLength: positive,
    }),
    /** Mixture of experts; `null` for a dense model. */
    experts: z
      .strictObject({
        /** `<architecture>.expert_count`. */
        count: z.int().min(2),
        /** `<architecture>.expert_used_count`: experts evaluated per token. */
        usedPerToken: positive,
        /** Size of the tensors that hold expert weights; part of `tensorBytes`. */
        bytes: count,
      })
      .nullable(),
  })
  .refine((summary) => summary.tensorBytes <= summary.fileBytes, {
    message: 'tensor data cannot be larger than the file',
    path: ['tensorBytes'],
  })
  .refine((summary) => summary.attention.headCountKv <= summary.attention.headCount, {
    message: 'more KV heads than attention heads',
    path: ['attention', 'headCountKv'],
  })
  .refine((summary) => !summary.experts || summary.experts.usedPerToken <= summary.experts.count, {
    message: 'more experts used per token than the model has',
    path: ['experts', 'usedPerToken'],
  })
  .refine((summary) => !summary.experts || summary.experts.bytes <= summary.tensorBytes, {
    message: 'expert tensors cannot be larger than all tensor data',
    path: ['experts', 'bytes'],
  });
export type GgufSummary = z.infer<typeof ggufSummarySchema>;

/**
 * Memory estimate for one context length, derived from a {@link GgufSummary} alone. It is an
 * estimate, never a measurement: `rule` names the formulas, so a corrected formula changes
 * the rule version and not this shape. Sizes are bytes. Unknown fields are rejected.
 */
export const memoryBreakdownSchema = z
  .strictObject({
    /** Version of the estimate formulas, e.g. `gguf-estimate/1`. */
    rule: z.string().regex(/^[a-z][a-z0-9-]*\/\d+$/, '<name>/<version>'),
    /** Context length in tokens the estimate is for. */
    ctx: positive,
    /** All tensor data of the file. */
    weightsBytes: count,
    /** Of `weightsBytes`, the expert tensors; 0 for a dense model. */
    expertBytes: count,
    /** KV cache of one sequence of `ctx` tokens. */
    kvBytes: count,
    /** Bytes per KV element the estimate assumes; 2 for f16. */
    kvElementBytes: z.number().positive(),
    /** Compute buffers of the engine. */
    computeBytes: count,
    /** `weightsBytes + kvBytes + computeBytes`. */
    totalBytes: count,
  })
  .refine((b) => b.totalBytes === b.weightsBytes + b.kvBytes + b.computeBytes, {
    message: 'totalBytes must equal weightsBytes + kvBytes + computeBytes',
    path: ['totalBytes'],
  })
  .refine((b) => b.expertBytes <= b.weightsBytes, {
    message: 'expert tensors cannot be larger than the weights',
    path: ['expertBytes'],
  });
export type MemoryBreakdown = z.infer<typeof memoryBreakdownSchema>;
