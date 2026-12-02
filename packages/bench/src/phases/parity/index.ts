import type { ParityReport } from '@memfit/contracts';
import type { PhaseContext, PhaseOutcome } from '../../runner/types.ts';

/** Context of the parity phase: the engine of this workload is still running. */
export type ParityContext = PhaseContext & {
  /** OpenAI base of the running engine, including the recipe's basePath. */
  readonly apiBase: string;
  readonly logprobs: boolean;
};

/**
 * Parity phase hook (P0-07 fills it in): compares the engine's output with its own reference
 * run. Called after the last repetition, before the engine stops.
 */
export type ParityPhase = (context: ParityContext) => Promise<PhaseOutcome<ParityReport>>;

export const parityPhase: ParityPhase = () =>
  Promise.resolve({ status: 'not-run', reason: 'parity: not run' });
