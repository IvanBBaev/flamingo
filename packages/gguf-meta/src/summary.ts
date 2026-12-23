import { ggufSummarySchema, type GgufSummary } from '@memfit/contracts';
import { GgufError } from './errors.ts';
import type { GgufHead, GgufValue } from './parse.ts';

/**
 * `general.file_type` → quantisation name, for the values the GGUF specification lists. A
 * value it does not list gives `null`: the reader never guesses a quantisation.
 */
export const FILE_TYPE_QUANTISATION: Readonly<Record<number, string>> = {
  0: 'F32',
  1: 'F16',
  2: 'Q4_0',
  3: 'Q4_1',
  4: 'Q4_1_SOME_F16',
  7: 'Q8_0',
  8: 'Q5_0',
  9: 'Q5_1',
  10: 'Q2_K',
  11: 'Q3_K_S',
  12: 'Q3_K_M',
  13: 'Q3_K_L',
  14: 'Q4_K_S',
  15: 'Q4_K_M',
  16: 'Q5_K_S',
  17: 'Q5_K_M',
  18: 'Q6_K',
};

/**
 * Tensors that hold the weights of the experts of a mixture-of-experts layer: the gate, up
 * and down matrices per expert (`ffn_gate_exp`, `ffn_up_exp`, `ffn_down_exp` in the
 * specification; files in the wild also write `…_exps`). The router `ffn_gate_inp` is not
 * an expert tensor.
 */
export const EXPERT_TENSOR = /(?:^|\.)ffn_(?:gate|up|down)_exps?(?:\.|$)/;

function text(head: GgufHead, key: string): string | null {
  const value = head.metadata.get(key);
  return typeof value === 'string' && value !== '' ? value : null;
}

function wholeNumber(value: GgufValue | undefined): number | null {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  // A value per layer: the largest one, which never underestimates.
  if (Array.isArray(value) && value.length > 0) return Math.max(...(value as number[]));
  return null;
}

/** A positive integer the summary cannot do without. */
function required(head: GgufHead, key: string): number {
  const value = wholeNumber(head.metadata.get(key));
  if (value === null) {
    const why =
      head.metadata.has(key) || head.skipped.has(key) ? 'is not an integer' : 'is missing';
    throw new GgufError('missing-key', `metadata key "${key}" ${why}`);
  }
  if (value <= 0) throw new GgufError('malformed', `metadata key "${key}" is ${value}`);
  return value;
}

/** A positive integer, or `fallback` when the file does not name it. */
function optional(head: GgufHead, key: string, fallback: number): number {
  if (!head.metadata.has(key) && !head.skipped.has(key)) return fallback;
  return required(head, key);
}

/** A count that may be zero; zero as well when the file does not name it. */
function count(head: GgufHead, key: string): number {
  if (!head.metadata.has(key) && !head.skipped.has(key)) return 0;
  const value = wholeNumber(head.metadata.get(key));
  if (value === null) throw new GgufError('missing-key', `metadata key "${key}" is not an integer`);
  if (value < 0) throw new GgufError('malformed', `metadata key "${key}" is ${value}`);
  return value;
}

/**
 * The summary of a parsed head for a file of `fileBytes` bytes. Throws `GgufError` when a
 * key the summary needs is missing or when the values contradict each other.
 */
export function summarize(head: GgufHead, fileBytes: number): GgufSummary {
  const architecture = text(head, 'general.architecture');
  if (architecture === null) {
    throw new GgufError('missing-key', 'metadata key "general.architecture" is missing');
  }
  const key = (name: string): string => `${architecture}.${name}`;

  const embeddingLength = required(head, key('embedding_length'));
  const headCount = required(head, key('attention.head_count'));
  const perHead = Math.floor(embeddingLength / headCount);
  if (perHead < 1) {
    throw new GgufError(
      'malformed',
      `${key('attention.head_count')} (${headCount}) is larger than ${key('embedding_length')} (${embeddingLength})`,
    );
  }

  // A dense model names no expert count, or names 0 or 1.
  const expertCount = count(head, key('expert_count'));
  const fileType = wholeNumber(head.metadata.get('general.file_type'));
  let parameterCount = 0;
  let expertBytes = 0;
  for (const tensor of head.tensors) {
    parameterCount += tensor.elements;
    if (EXPERT_TENSOR.test(tensor.name)) expertBytes += tensor.bytes;
  }
  if (!Number.isSafeInteger(parameterCount)) {
    throw new GgufError('limit', 'the model has more parameters than this reader counts');
  }

  const summary = {
    formatVersion: head.version,
    fileBytes,
    architecture,
    name: text(head, 'general.name'),
    quantisation: fileType === null ? null : (FILE_TYPE_QUANTISATION[fileType] ?? null),
    tensorCount: head.tensors.length,
    parameterCount,
    tensorBytes: head.dataBytes,
    trainedContext: required(head, key('context_length')),
    layers: required(head, key('block_count')),
    embeddingLength,
    attention: {
      headCount,
      headCountKv: optional(head, key('attention.head_count_kv'), headCount),
      keyLength: optional(head, key('attention.key_length'), perHead),
      valueLength: optional(head, key('attention.value_length'), perHead),
    },
    experts:
      expertCount >= 2
        ? {
            count: expertCount,
            usedPerToken: required(head, key('expert_used_count')),
            bytes: expertBytes,
          }
        : null,
  };
  const parsed = ggufSummarySchema.safeParse(summary);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new GgufError(
      'malformed',
      `${issue?.path.join('.') ?? 'summary'}: ${issue?.message ?? 'not a valid summary'}`,
    );
  }
  return parsed.data;
}
