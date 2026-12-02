import { z } from 'zod';

/** v0 marker (data-contracts §1, §3.4). Frozen by P0-07 during Phase 0. */
export const PARITY_CONTRACT_VERSION = 0;

const percent = z.number().min(0).max(100);

/**
 * Temperature-0 comparison of a run against the engine's own fully resident reference run
 * (data-contracts §3.4, feature F05). `klMean` and `pplDeltaPct` are absent (never 0, never
 * null) when the engine gives no logprobs. In `bit-exact` mode `pass` means every token (and
 * every logprob, where they exist) was identical. Unknown fields are rejected.
 */
export const parityReportSchema = z.strictObject({
  mode: z.enum(['bit-exact', 'tolerance']),
  /** Record id of the reference run; `self` in the reference run's own record. */
  referenceRecordId: z.string().min(1),
  /** Length of the identical token prefix (the shortest over the parity prompts). */
  agreementTokens: z.int().nonnegative(),
  top1AgreementPct: percent,
  /** Mean KL(reference ‖ run) in nats per compared position; only where logprobs exist. */
  klMean: z.number().nonnegative().optional(),
  /** Perplexity change of the run against the reference on the shared prefix, in %. */
  pplDeltaPct: z.number().optional(),
  /** A/A distance of the reference against itself: % of token positions that differ. */
  aaBoundPct: percent,
  pass: z.boolean(),
});
export type ParityReport = z.infer<typeof parityReportSchema>;
