import { z } from 'zod';

/** v0 marker (data-contracts §1, §3.1). Owned by P0-02 during Phase 0. */
export const MEMORY_CONTRACT_VERSION = 0;

const bytes = z.number().int().nonnegative();

/** One sample of the CP6 metric and its context (ADR 0002, data-contracts §3.1). */
export const memorySampleSchema = z.strictObject({
  /** Milliseconds since run start. */
  tMs: z.number().nonnegative(),
  /** Summed `phys_footprint` of the engine process tree. */
  footprintBytes: bytes,
  /** Resident pages of the model file (vmtouch); `null` when residency is unknown. */
  modelResidentBytes: bytes.nullable(),
  swapUsedBytes: bytes.nullable(),
  compressedBytes: bytes.nullable(),
  /** Kernel memory pressure level. */
  pressure: z.enum(['normal', 'warn', 'critical']).nullable(),
});
export type MemorySample = z.infer<typeof memorySampleSchema>;

/** Most notes one series keeps. */
export const MEMORY_NOTES_MAX = 20;

/** A sampled run: the samples, the tools that produced them and the CP6 peak. */
export const memorySeriesSchema = z.strictObject({
  /** Tree membership transitions observed while polling. */
  treeChanges: z.number().int().nonnegative().optional(),
  /** At least one measured point before readiness on every launch. */
  startupCovered: z.boolean().optional(),
  quality: z
    .strictObject({
      requestedHz: z.number().positive(),
      maxGapMs: z.number().nonnegative(),
      missingSamples: z.number().int().nonnegative(),
      polls: z.number().int().nonnegative(),
      residentPolls: z.number().int().nonnegative(),
      /** Successful residency readings per second; absent when there was none. */
      residentHz: z.number().nonnegative().optional(),
      /** Longest time without a residency reading, run start and end included. */
      residentMaxGapMs: z.number().nonnegative().optional(),
      ballastVerified: z.boolean().nullable(),
    })
    .optional(),
  source: z.enum(['footprint', 'top', 'rss-proxy']),
  residency: z.enum(['vmtouch', 'unknown']),
  /** Achieved sampling rate, not the requested one. */
  hz: z.number().nonnegative(),
  samples: z.array(memorySampleSchema),
  /** Max over samples of `footprintBytes + modelResidentBytes`. */
  peakCp6Bytes: bytes,
  /** Max over samples of `footprintBytes`; absent without a sample. */
  sampledPeakBytes: bytes.optional(),
  /**
   * Sum over every process seen in the tree of its lifetime peak as the kernel reports it, to
   * cross-check `sampledPeakBytes`. An upper bound: the processes need not peak together.
   * Absent when a process has no peak, and for every source but `footprint`.
   */
  kernelPeakBytes: bytes.optional(),
  /** Warnings the sampler raised, each text once; absent when there was none. */
  notes: z.array(z.string()).max(MEMORY_NOTES_MAX).optional(),
});
export type MemorySeries = z.infer<typeof memorySeriesSchema>;
