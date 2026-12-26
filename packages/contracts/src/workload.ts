import { z } from 'zod';

/** v0 marker: the workload parts of a bench record (data-contracts §3.12). */
export const WORKLOAD_CONTRACT_VERSION = 0;

const nonNegative = z.number().nonnegative();

/** The Phase 0 workloads (story P0-04). */
export const benchWorkloadNameSchema = z.enum([
  'decode-8k',
  'decode-32k',
  'prefill-cold-12k',
  'ttft-warm-16k',
  'sustained',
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
});
export type RequestEvidence = z.infer<typeof requestEvidenceSchema>;
