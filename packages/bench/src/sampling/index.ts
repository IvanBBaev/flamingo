import type { MemorySeries } from '@memfit/contracts';
import { sampleFootprint } from '@memfit/footprint';

/**
 * The memory sampler the runner starts after the engine is up and stops (by aborting) after
 * the last repetition. Same signature as `sampleFootprint` in `@memfit/footprint`.
 */
export type Sampler = (
  pid: number,
  options: {
    readonly intervalMs: number;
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
export const fakeSampler: Sampler = (_pid, options) =>
  new Promise((resolve) => {
    const series: MemorySeries = {
      source: 'rss-proxy',
      residency: 'unknown',
      hz: 0,
      samples: [],
      peakCp6Bytes: 0,
    };
    const signal = options.signal;
    if (signal === undefined || signal.aborted) {
      resolve(series);
      return;
    }
    signal.addEventListener('abort', () => resolve(series), { once: true });
  });

/** The real CP6 sampler from `@memfit/footprint`; it never throws for a missing tool. */
export const footprintSampler: Sampler = (pid, options) => sampleFootprint(pid, options);
