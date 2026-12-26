import type { MemorySeries } from '@memfit/contracts';
import { sampleFootprint } from '@memfit/footprint';

/**
 * The memory sampler the runner starts at spawn and stops (by aborting) after
 * the last repetition. Same signature as `sampleFootprint` in `@memfit/footprint`.
 */
export type Sampler = (
  pid: number,
  options: {
    readonly intervalMs: number;
    readonly minimumWiredBytes?: number;
    readonly signal?: AbortSignal;
    readonly modelFile?: string;
  },
) => Promise<MemorySeries>;

/** Default sampling interval (overview §2.1: `footprint --sample 0.1`). */
export const DEFAULT_SAMPLE_INTERVAL_MS = 100;

/**
 * Sampler that takes no samples and reports an RSS proxy with unknown residency (the record
 * labels it as such). For tests, and for hosts where sampling is not wanted.
 */
export const fakeSampler: Sampler = seriesSampler({
  source: 'rss-proxy',
  residency: 'unknown',
  hz: 0,
  samples: [],
  peakCp6Bytes: 0,
});

/**
 * Sampler fake that returns a given series once sampling stops (tests inject swap growth or
 * pressure this way). `series` may depend on the engine PID.
 */
export function seriesSampler(series: MemorySeries | ((pid: number) => MemorySeries)): Sampler {
  return (pid, options) =>
    new Promise((resolve) => {
      const done = () => resolve(typeof series === 'function' ? series(pid) : series);
      const signal = options.signal;
      if (signal === undefined || signal.aborted) {
        done();
        return;
      }
      signal.addEventListener('abort', done, { once: true });
    });
}

/**
 * The real CP6 sampler from `@memfit/footprint` (`/usr/bin/footprint`, `sysctl`, `vm_stat`,
 * `vmtouch`, `top`); it never throws for a missing tool. The runner's default.
 */
export const footprintSampler: Sampler = (pid, options) => sampleFootprint(pid, options);
