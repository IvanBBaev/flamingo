import { canonicalSha256 } from './canonical.ts';
import { z } from 'zod';
import { cacheStateSchema, enforcementReportSchema } from './cache-state.ts';
import { ggufSummarySchema, memoryBreakdownSchema } from './gguf.ts';
import { hostReportSchema } from './host-report.ts';
import { memorySeriesSchema } from './memory.ts';
import { parityReportSchema } from './parity.ts';
import { versionCheckSchema } from './recipe.ts';
import { validityReportSchema } from './validity.ts';
import {
  benchLatencySchema,
  benchPromptSchema,
  benchResultsSchema,
  benchWorkloadNameSchema,
  requestEvidenceSchema,
} from './workload.ts';

/** v0 marker: Phase 0 shape of a bench record (data-contracts §3.3). */
export const BENCH_RECORD_CONTRACT_VERSION = 0;

export const BENCH_RECORD_SCHEMA_ID = 'memfit.bench-record/0';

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

/** What was measured, as one digest and its fields; repeats of a cell share the `id`. */
const configurationSchema = z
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
  .refine(({ id, ...fields }) => canonicalSha256(fields) === id, 'configuration digest mismatch');

const engineSchema = z.strictObject({
  recipeId: z.string().min(1),
  version: z.string().min(1),
  /** The probed version against the recipe's range; absent on rows before P0-30. */
  versionCheck: versionCheckSchema.optional(),
  argv: z.array(z.string()).min(1),
  /**
   * The model name the engine gave in `/v1/models` before the first request (P0-61); `unknown`
   * when it named none. Absent when it was not asked, and on rows before P0-61.
   */
  servedModel: z.string().min(1).optional(),
});

const modelSchema = z.strictObject({
  file: z.string().min(1),
  sha256: sha256Schema,
  sizeBytes: z.int().nonnegative(),
  /** From the GGUF header; `unknown` when it names none. Before P0-61, from the file name. */
  quant: z.string().min(1),
  /** From the GGUF header; `unknown` for a directory or another format. */
  arch: z.string().min(1),
  /** Mixture of experts by the GGUF header, `null` for a dense model; absent when not known. */
  experts: ggufSummarySchema.shape.experts.optional(),
  /** What the header says the model needs at the context of the run; never a measurement. */
  estimate: memoryBreakdownSchema.optional(),
});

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
  configuration: configurationSchema.optional(),
  createdAt: z.iso.datetime({ offset: true }),
  /** The exact argv that produced the record, home directory shown as `~`. */
  command: z.array(z.string()).min(1),
  host: hostReportSchema,
  engine: engineSchema,
  model: modelSchema,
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
    prompt: benchPromptSchema.optional(),
  }),
  cache: cacheStateSchema,
  enforcement: enforcementReportSchema,
  results: benchResultsSchema,
  latency: benchLatencySchema.optional(),
  /** What the measured requests saw. Absent on rows before round 4 (P0-40 to P0-42). */
  requests: requestEvidenceSchema.optional(),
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

export const BENCH_FAILURE_SCHEMA_ID = 'memfit.bench-failure/0';

/** Where a run stood when its engine ended. */
export const benchFailurePhaseSchema = z.enum(['launch', 'sizing', 'warm-up', 'measure', 'parity']);

/** How the engine ended, as far as the runner could see it. */
export const benchFailureExitSchema = z.discriminatedUnion('class', [
  z.strictObject({ class: z.literal('exit-code'), code: z.int() }),
  z.strictObject({ class: z.literal('signal'), signal: z.string().min(1) }),
  /** Not healthy in time, or a request that hit its time limit. */
  z.strictObject({ class: z.literal('timeout') }),
  /** The server stopped answering and no exit status was seen. */
  z.strictObject({ class: z.literal('refused') }),
  /** macOS ended the engine for memory; `reason` is the one of its jetsam report. */
  z.strictObject({ class: z.literal('killed-by-jetsam'), reason: z.string().min(1) }),
]);

/**
 * One workload that has no result because its engine ended (P0-58). Not a measurement: it has
 * its own schema id and no results, and it lives in `<out>/failures/`. `id` and `hash` are
 * computed as for a bench record, with `BENCH_RECORD_ID_OMIT`.
 */
export const benchFailureSchema = z.strictObject({
  schema: z.literal(BENCH_FAILURE_SCHEMA_ID),
  id: sha256Schema,
  executionId: z.uuid(),
  configuration: configurationSchema,
  createdAt: z.iso.datetime({ offset: true }),
  command: z.array(z.string()).min(1),
  host: hostReportSchema,
  engine: engineSchema,
  model: modelSchema,
  cache: cacheStateSchema,
  enforcement: enforcementReportSchema,
  phase: benchFailurePhaseSchema,
  exit: benchFailureExitSchema,
  /** The samples up to the end of the engine; empty when there was no sampler. */
  memory: memorySeriesSchema,
  /** The last lines the engine wrote to stderr, with the home directory replaced. */
  stderrTail: z.string().min(1).optional(),
  reasons: z.array(z.string()).min(1),
  hash: sha256Schema,
});
export type BenchFailure = z.infer<typeof benchFailureSchema>;
