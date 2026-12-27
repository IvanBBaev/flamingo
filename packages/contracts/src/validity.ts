import { z } from 'zod';

/** v0 marker (data-contracts §1, §3.4). Owned by P0-05 during Phase 0. */
export const VALIDITY_CONTRACT_VERSION = 0;

const bytes = z.number().int().nonnegative();

/** The machine state a run started from (data-contracts §3.4). */
export const validityPreflightSchema = z.strictObject({
  acPower: z.boolean(),
  /** `HostReport.lowPowerMode`: `null` when unreadable, absent when the host report has none. */
  lowPowerMode: z.boolean().nullable().optional(),
  /** Thermal state as `HostReport.thermal` reports it, e.g. `nominal`. */
  thermal: z.string(),
  freeBytes: bytes,
  /** `HostReport.availableBytes`: `null` when unreadable, absent when the host report has none. */
  availableBytes: bytes.nullable().optional(),
  swapStartBytes: bytes,
  settleMs: z.number().nonnegative(),
  loadAvg1: z.number().nonnegative(),
});
export type ValidityPreflight = z.infer<typeof validityPreflightSchema>;

/**
 * Whether a run counts (ADR 0002 §2, data-contracts §3.4). `INVALID` always carries at least
 * one reason, e.g. `on battery`, `low power mode`, `thermal: serious`, `swap delta 312 MiB`,
 * `footprint peak missed between samples: kernel 4396 MiB, sampled 4096 MiB (...)`.
 */
export const validityReportSchema = z
  .strictObject({
    status: z.enum(['valid', 'INVALID']),
    reasons: z.array(z.string().min(1)),
    preflight: validityPreflightSchema,
    inRun: z.strictObject({
      thermalWorst: z.string().min(1),
      thermalSamples: z.int().nonnegative(),
    }),
    /** A/A calibration of this session: spread of two runs of one recipe against its bound. */
    aa: z
      .strictObject({ spreadPct: z.number().nonnegative(), boundPct: z.number().nonnegative() })
      .optional(),
    /** Canary engine against its reference row. */
    canary: z.strictObject({ recipeId: z.string().min(1), deltaPct: z.number() }).optional(),
  })
  .refine((report) => (report.status === 'INVALID') === report.reasons.length > 0, {
    message: 'an INVALID report needs at least one reason and a valid one none',
    path: ['reasons'],
  });
export type ValidityReport = z.infer<typeof validityReportSchema>;
