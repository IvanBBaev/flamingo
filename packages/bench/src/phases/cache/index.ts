// Cache phase (mvp-features F04): the page-cache state of the model file and the `--enforced N`
// ballast. Every external effect goes through injected tools; the defaults are the real ones.
import type { CacheState, EnforcementReport } from '@memfit/contracts';
import { runCommand, type RunCommand } from '@memfit/footprint';
import type { PhaseContext, PhaseOutcome } from '../../runner/types.ts';
import { placeBallast, type BallastTools, type PlacedBallast } from './ballast.ts';
import { prepareCacheState } from './residency.ts';
import { realBallastTools } from './tools.ts';

export { ballastBytes, capBytesOf, parseMemorySnapshot } from './ballast-size.ts';
export { placeBallast, type BallastProcess, type BallastTools } from './ballast.ts';
export { planFiller, writeFillerFile, type FillerPlan, type FillerShape } from './gguf-filler.ts';
export { createBallastRegistry, type BallastRegistry, type SignalHost } from './registry.ts';
export { parseResidencyPct, prepareCacheState } from './residency.ts';
export {
  BallastSweepError,
  ballastRunDir,
  findOrphans,
  listProcesses,
  sweepOrphanedBallast,
  type ListedProcess,
  type Orphan,
  type SweepResult,
  type SweepTools,
} from './sweep.ts';

/** What the cache phase sees: the phase context plus the preflight free memory. */
export type CacheContext = PhaseContext & {
  /** Free memory in bytes at preflight; reported when the cap is not enforced. */
  readonly freeBytes: number;
  readonly warn?: (message: string) => void;
};

export type CacheReport = {
  readonly minimumWiredBytes?: number;
  readonly cache: CacheState;
  readonly enforcement: EnforcementReport;
  /** Why the requested state was not reached; each one makes the record INVALID. */
  readonly reasons?: readonly string[];
  /**
   * Tears the ballast down (stops its process, removes the filler). Present only while a
   * ballast is in place; the runner awaits it after the engine stops, however the run ends.
   */
  readonly release?: () => Promise<void>;
};

export type CachePhase = (context: CacheContext) => Promise<PhaseOutcome<CacheReport>>;

export type CachePhaseTools = {
  /** Runs `vmtouch` for residency, eviction and loading. */
  readonly run: RunCommand;
  /** The ballast tools for one call. */
  readonly ballast: (context: CacheContext) => BallastTools;
};

/**
 * Builds the cache phase. With `--enforced N` the ballast is placed first, so the cache state
 * is prepared and verified under the cap; then the model file is brought into the requested
 * state. A requested cap that is not applied, or not verified, is a reason: the run goes on, but
 * its record is INVALID. If preparing fails, the ballast is released before the error propagates.
 */
export function createCachePhase(tools: Partial<CachePhaseTools> = {}): CachePhase {
  const run = tools.run ?? runCommand;
  const ballastTools =
    tools.ballast ??
    ((context: CacheContext) =>
      realBallastTools({
        recipeFlag: context.flags.recipe,
        ...(context.warn === undefined ? {} : { warn: context.warn }),
      }));
  return async (context) => {
    let placed: PlacedBallast | undefined;
    if (context.flags.enforcedGb !== undefined) {
      placed = await placeBallast(
        {
          enforcedGb: context.flags.enforcedGb,
          host: context.host,
          freeBytes: context.freeBytes,
          ...(context.signal === undefined ? {} : { signal: context.signal }),
        },
        ballastTools(context),
      );
    }
    try {
      const prepared = await prepareCacheState(
        context.cacheState,
        context.modelPath,
        context.host.tools.vmtouch,
        run,
      );
      return {
        status: 'done',
        report: {
          cache: prepared.cache,
          enforcement: placed?.enforcement ?? { mode: 'unenforced', freeBytes: context.freeBytes },
          reasons:
            placed?.notApplied === undefined
              ? prepared.reasons
              : [
                  ...prepared.reasons,
                  `enforcement: ${context.flags.enforcedGb} GB requested, not applied: ${placed.notApplied}`,
                ],
          ...(placed?.minimumWiredBytes === undefined
            ? {}
            : { minimumWiredBytes: placed.minimumWiredBytes }),
          ...(placed?.release === undefined ? {} : { release: placed.release }),
        },
      };
    } catch (error) {
      await placed?.release?.();
      throw error;
    }
  };
}

/** The real cache phase. */
export const cachePhase: CachePhase = createCachePhase();
