import type { CacheState, EnforcementReport } from '@memfit/contracts';
import type { PhaseContext, PhaseOutcome } from '../../runner/types.ts';

export type CacheReport = {
  readonly cache: CacheState;
  readonly enforcement: EnforcementReport;
};

/**
 * Cache-state and enforcement phase hook (P0-06 fills it in): brings the model file into the
 * requested cache state and, with `--enforced`, places the ballast. Called after the validity
 * phase and before the engine starts.
 */
export type CachePhase = (context: PhaseContext) => Promise<PhaseOutcome<CacheReport>>;

export const cachePhase: CachePhase = () =>
  Promise.resolve({ status: 'not-run', reason: 'cache: not run' });
