import { z } from 'zod';

/** v0 marker: the workload parts of a bench record (data-contracts §3.12). */
export const WORKLOAD_CONTRACT_VERSION = 0;

const nonNegative = z.number().nonnegative();

/** The Phase 0 workloads (story P0-04), then the sized ones that only run by name (P0-43). */
export const benchWorkloadNameSchema = z.enum([
  'decode-8k',
  'decode-32k',
  'prefill-cold-12k',
  'ttft-warm-16k',
  'sustained',
  'prefill-cold-4k',
  'prefill-cold-16k',
  'ttft-warm-8k',
  'ttft-warm-32k',
]);
export type BenchWorkloadName = z.infer<typeof benchWorkloadNameSchema>;

export const benchResultsSchema = z.strictObject({
  median: nonNegative,
  min: nonNegative,
  max: nonNegative,
  spreadPct: nonNegative,
  unit: z.enum(['tok/s', 'ms']),
  perRep: z.array(nonNegative).min(1),
});
export type BenchResults = z.infer<typeof benchResultsSchema>;

/** Prompt size of a workload in tokens (P0-32); the record's `workload.prompt`. */
export const benchPromptSchema = z.strictObject({
  nominalCtx: z.int().positive().nullable(),
  target: z.int().positive().nullable(),
  tokensMin: z.int().nonnegative().nullable(),
  tokensMax: z.int().nonnegative().nullable(),
});
export type BenchPrompt = z.infer<typeof benchPromptSchema>;

/** Latency summary over the measured requests; the record's `latency`. */
export const benchLatencySchema = z.strictObject({
  ttftMs: z.strictObject({
    p50: nonNegative.nullable(),
    p90: nonNegative.nullable(),
    p95: nonNegative.nullable(),
  }),
  interTokenMedianMs: nonNegative.nullable(),
  sustainedDropPct: z.number().nullable(),
  usableAnswerMedianMs: nonNegative,
});
export type BenchLatency = z.infer<typeof benchLatencySchema>;

/** A rate the engine reported itself, next to the one memfit measured (P0-41). */
const engineRateSchema = z.strictObject({
  medianTps: nonNegative,
  /** Largest difference by size, in percent of memfit's rate; positive: the engine claims more. */
  maxDiffPct: z.number().nullable(),
});

/**
 * Evidence from the measured requests; the record's `requests`. Every field is optional, so
 * records written before it existed still validate.
 */
export const requestEvidenceSchema = z.strictObject({
  /** Fewest and most streamed reasoning events in one request (P0-40). */
  reasoningEvents: z
    .strictObject({ min: z.int().nonnegative(), max: z.int().nonnegative() })
    .optional(),
  /** Median time to the first content event; null when no request reached its answer. */
  firstAnswerMedianMs: nonNegative.nullable().optional(),
  /** Most prompt tokens one request took from the prompt cache; null when none was reported. */
  cachedTokensMax: z.int().nonnegative().nullable().optional(),
  /** Null when the engine reported no such rate. */
  engineDecode: engineRateSchema.nullable().optional(),
  enginePrefill: engineRateSchema.nullable().optional(),
  /** Digest of the text corpus the prompts are cut from (P0-42). */
  corpusSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'lower-case hex sha256')
    .optional(),
  /** From the sizing pass; null when it did not confirm a size, as for `sustained`. */
  tokensPerWord: nonNegative.nullable().optional(),
  templateTokens: nonNegative.nullable().optional(),
});
export type RequestEvidence = z.infer<typeof requestEvidenceSchema>;
