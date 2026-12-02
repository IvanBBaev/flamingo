import type { ValidityReport } from '@memfit/contracts';
import type { PhaseContext, PhaseOutcome } from '../../runner/types.ts';

/** Context of the validity phase: the preflight numbers the runner already collected. */
export type ValidityContext = PhaseContext & {
  readonly freeBytes: number;
  readonly loadAvg1: number;
};

/**
 * Validity phase hook (P0-05 fills it in): preflight checks and A/A calibration before a
 * workload. Called first, before the cache phase and before the engine starts.
 */
export type ValidityPhase = (context: ValidityContext) => Promise<PhaseOutcome<ValidityReport>>;

export const validityPhase: ValidityPhase = () =>
  Promise.resolve({ status: 'not-run', reason: 'validity: not run' });
