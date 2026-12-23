import { canonicalSha256 } from './canonical.ts';
import { z } from 'zod';
import { cacheStateSchema, enforcementReportSchema } from './cache-state.ts';
import { hostReportSchema } from './host-report.ts';
import { memorySeriesSchema } from './memory.ts';
import { parityReportSchema } from './parity.ts';
import { versionCheckSchema } from './recipe.ts';
import { validityReportSchema } from './validity.ts';

/** v0 marker: Phase 0 shape of a bench record (data-contracts §3.3). */
export const BENCH_RECORD_CONTRACT_VERSION = 0;

export const BENCH_RECORD_SCHEMA_ID = 'memfit.bench-record/0';

/** The Phase 0 workloads (story P0-04). */
export const benchWorkloadNameSchema = z.enum([
  'decode-8k',
  'decode-32k',
  'prefill-cold-12k',
  'ttft-warm-16k',
  'sustained',
]);
export type BenchWorkloadName = z.infer<typeof benchWorkloadNameSchema>;

/** Labels a record can carry; `phase0` marks every row written during Phase 0. */
export const benchLabelSchema = z.enum([
  'enforced',
  'unenforced',
  'rss-proxy',
  'residency-unknown',
  'simulated-16GB',
  'community',
  'phase0',
]);
export type BenchLabel = z.infer<typeof benchLabelSchema>;

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, 'lower-case hex sha256');
const nonNegative = z.number().nonnegative();

export const benchResultsSchema = z.strictObject({
  median: nonNegative,
  min: nonNegative,
  max: nonNegative,
  spreadPct: nonNegative,
  unit: z.enum(['tok/s', 'ms']),
  perRep: z.array(nonNegative).min(1),
});
export type BenchResults = z.infer<typeof benchResultsSchema>;

/**
 * One workload on one engine, model and host. `id` covers everything but `id`, `hash` and
 * `createdAt` (executionId distinguishes repeats even at the same timestamp);
 * `hash` covers everything but `hash`. Unknown fields are rejected.
 */
export const benchRecordSchema = z.strictObject({
  schema: z.literal(BENCH_RECORD_SCHEMA_ID),
  id: sha256Schema,
  /** Absent on legacy rows. Execution nonces distinguish independent repeats. */
  executionId: z.uuid().optional(),
  configuration: z
    .strictObject({
      id: sha256Schema,
      method: z.string(),
      machineSha256: sha256Schema,
      recipeId: z.string(),
      version: z.string(),
      recipeSha256: sha256Schema.nullable(),
      executableSha256: sha256Schema.nullable(),
      scripts: z.array(sha256Schema),
      modelSha256: sha256Schema,
      tokenizerSha256: sha256Schema,
      ctx: z.int().positive(),
      batch: z.string(),
      microbatch: z.string(),
      kvK: z.string(),
      kvV: z.string(),
      offload: z.string(),
      cache: z.enum(['warm', 'cold', 'reference', 'uncached']),
      capMib: nonNegative.nullable(),
      enforcedGb: nonNegative.nullable(),
      workload: benchWorkloadNameSchema,
      maxTokens: z.int().positive(),
      repetitions: z.int().positive(),
      parity: z.boolean(),
      promptSha256: sha256Schema,
      /** Reported prompt tokens the workload aims at (P0-32); null for `sustained`. */
      promptTarget: z.int().positive().nullable().optional(),
    })
    .refine(({ id, ...fields }) => canonicalSha256(fields) === id, 'configuration digest mismatch')
    .optional(),
  createdAt: z.iso.datetime({ offset: true }),
  /** The exact argv that produced the record, home directory shown as `~`. */
  command: z.array(z.string()).min(1),
  host: hostReportSchema,
  engine: z.strictObject({
    recipeId: z.string().min(1),
    version: z.string().min(1),
    /** The probed version against the recipe's range; absent on rows before P0-30. */
    versionCheck: versionCheckSchema.optional(),
    argv: z.array(z.string()).min(1),
  }),
  model: z.strictObject({
    file: z.string().min(1),
    sha256: sha256Schema,
    sizeBytes: z.int().nonnegative(),
    quant: z.string().min(1),
    arch: z.string().min(1),
  }),
  workload: z.strictObject({
    name: benchWorkloadNameSchema,
    promptSha256: sha256Schema,
    maxTokens: z.int().positive(),
    repetitions: z.int().positive(),
    /**
     * Prompt size in tokens (P0-32): the nominal context and the target (null for
     * `sustained`), and the smallest and largest prompt count the measured requests
     * reported (null without usage). Absent on rows before `bench/3`.
     */
    prompt: z
      .strictObject({
        nominalCtx: z.int().positive().nullable(),
        target: z.int().positive().nullable(),
        tokensMin: z.int().nonnegative().nullable(),
        tokensMax: z.int().nonnegative().nullable(),
      })
      .optional(),
  }),
  cache: cacheStateSchema,
  enforcement: enforcementReportSchema,
  results: benchResultsSchema,
  latency: z
    .strictObject({
      ttftMs: z.strictObject({
        p50: nonNegative.nullable(),
        p90: nonNegative.nullable(),
        p95: nonNegative.nullable(),
      }),
      interTokenMedianMs: nonNegative.nullable(),
      sustainedDropPct: z.number().nullable(),
      usableAnswerMedianMs: nonNegative,
    })
    .optional(),
  timing: z.strictObject({
    engineStartMs: nonNegative,
    workloadMs: nonNegative,
    /** The session's sizing pass: engine start, requests and stop (P0-32). */
    sizingMs: nonNegative.optional(),
    coldTrials: z
      .array(
        z.strictObject({
          cache: cacheStateSchema,
          enforcement: enforcementReportSchema,
          engineStartMs: nonNegative,
          loadMs: nonNegative.nullable(),
          prefillMs: nonNegative.nullable(),
          ttftMs: nonNegative,
        }),
      )
      .optional(),
  }),
  memory: memorySeriesSchema,
  parity: parityReportSchema.optional(),
  validity: validityReportSchema,
  labels: z.array(benchLabelSchema),
  hash: sha256Schema,
});
export type BenchRecord = z.infer<typeof benchRecordSchema>;

/** Top-level fields left out of `id` in addition to `id` and `hash` (data-contracts §4). */
export const BENCH_RECORD_ID_OMIT = ['createdAt'] as const;
