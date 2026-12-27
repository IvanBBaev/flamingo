import { resolve } from 'node:path';
import type { HostReport } from '@memfit/contracts';
import type { WorkloadName } from '../workloads/index.ts';

/** Cache states a run can ask for (data-contracts §3.4). */
export const CACHE_STATES = ['cold', 'warm', 'uncached', 'reference'] as const;
export type CacheStateName = (typeof CACHE_STATES)[number];

/** Every `memfit bench` flag, parsed once and handed to the runner and every phase. */
export type BenchFlags = {
  readonly dryRun?: boolean;
  readonly json?: boolean;
  readonly recipe: string;
  /** `--engine-dir`: working directory of the version probe and the engine; default: ours. */
  readonly engineDir?: string;
  readonly model: string;
  readonly ctx: number;
  readonly reps: number;
  /** Overrides each workload's default cache state. */
  readonly cache?: CacheStateName;
  /** `--enforced <GB>`: memory cap in GB (1 GB = 1024 MiB). */
  readonly enforcedGb?: number;
  readonly capMib?: number;
  /** `--require-enforced`: start no engine unless the `--enforced` cap is in force. */
  readonly requireEnforced?: boolean;
  readonly parity: boolean;
  readonly out: string;
  /** Run only these workloads (all by default). */
  readonly workloads?: readonly WorkloadName[];
  /** `--wait`: wait for another running bench instead of failing on its `bench.lock`. */
  readonly wait?: boolean;
  /** `--when-valid`: minutes to wait for a pre-flight that passes before the run starts. */
  readonly whenValidMinutes?: number;
  /** `--quiet`: no progress lines; warnings, errors and results are still printed. */
  readonly quiet?: boolean;
};

/** What a phase hook returns: either it ran and produced its report, or why it did not run. */
export type PhaseOutcome<T> =
  | { readonly status: 'done'; readonly report: T }
  | { readonly status: 'not-run'; readonly reason: string };

/** What every phase sees about the workload it is called for. */
export type PhaseContext = {
  readonly flags: BenchFlags;
  readonly workload: WorkloadName;
  readonly cacheState: CacheStateName;
  readonly host: HostReport;
  /** Absolute path of the model file. */
  readonly modelPath: string;
  readonly signal?: AbortSignal;
};

/** Why `--cap-mib` has no effect: the recipe does not pass the cap to its engine (P0-60). */
export function unusedCapReason(recipeId: string, capMib: number): string {
  return `--cap-mib ${capMib} has no effect: recipe ${recipeId} does not use \${capMib}`;
}

export function engineCap(flags: BenchFlags): number | undefined {
  return (
    flags.capMib ??
    (flags.enforcedGb === undefined ? undefined : Math.round(flags.enforcedGb * 1024))
  );
}

/** The options an engine is opened with; empty without `--engine-dir`. */
export function engineOptions(flags: Pick<BenchFlags, 'engineDir'>): { readonly cwd?: string } {
  return flags.engineDir === undefined ? {} : { cwd: resolve(flags.engineDir) };
}
