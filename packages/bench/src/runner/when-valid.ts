import { resolve } from 'node:path';
import type { WorkloadName } from '../workloads/index.ts';
import type { BenchCollaborators } from './index.ts';
import type { BenchFlags } from './types.ts';

/** How long `--when-valid` waits when no number of minutes is given. */
export const WHEN_VALID_MINUTES = 30;
const POLL_MS = 15_000;

/** The pre-flight did not pass within `--when-valid`; nothing was started. */
export class PreflightTimeoutError extends Error {
  override readonly name = 'PreflightTimeoutError';
}

/**
 * `--when-valid`: probes the host again and again until the pre-flight checks pass, and throws
 * `PreflightTimeoutError` at the limit. The failing checks are named at the start and whenever
 * another check fails; a changed number alone (the load moves all the time) prints nothing.
 */
export async function waitUntilValid(
  c: Pick<
    BenchCollaborators,
    'probeHost' | 'validity' | 'freeMemory' | 'loadAvg1' | 'now' | 'wait' | 'warn'
  >,
  flags: BenchFlags,
  workload: WorkloadName,
  minutes: number,
  signal?: AbortSignal,
): Promise<void> {
  const limitMs = minutes * 60_000;
  const start = c.now();
  let named: string | undefined;
  for (;;) {
    signal?.throwIfAborted();
    const outcome = await c.validity({
      flags,
      workload,
      cacheState: flags.cache ?? 'warm',
      host: await c.probeHost(),
      modelPath: resolve(flags.model),
      freeBytes: c.freeMemory(),
      loadAvg1: c.loadAvg1(),
      settleMs: 0,
      ...(signal === undefined ? {} : { signal }),
    });
    const reasons = outcome.status === 'done' ? outcome.report.reasons : [outcome.reason];
    if (outcome.status === 'done' && outcome.report.status === 'valid') {
      if (named !== undefined) c.warn('the pre-flight is valid now, starting');
      return;
    }
    const text = reasons.join('; ');
    const leftMs = limitMs - (c.now() - start);
    if (leftMs <= 0) {
      throw new PreflightTimeoutError(
        `the pre-flight is still INVALID after ${minutes} min, nothing was measured: ${text}`,
      );
    }
    const checks = text.replace(/\d+(\.\d+)?/g, '#');
    if (checks !== named) c.warn(`waiting up to ${minutes} min for a valid pre-flight: ${text}`);
    named = checks;
    await c.wait(Math.min(POLL_MS, leftMs), signal);
  }
}
