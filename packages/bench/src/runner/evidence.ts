import { setTimeout as delay } from 'node:timers/promises';
import type { HostReport, ValidityReport } from '@memfit/contracts';
import { THERMAL_STATES } from '@memfit/host-probe';
import { VALIDITY_THRESHOLDS } from '../phases/validity/index.ts';
import type { BenchCollaborators } from './index.ts';

export const waitForPoll = async (ms: number, signal?: AbortSignal): Promise<void> => {
  await delay(ms, undefined, { signal });
};

/** Poll load only before launch. Refresh the host snapshot after a long wait. */
export async function settle(
  c: Pick<BenchCollaborators, 'probeHost' | 'loadAvg1' | 'now' | 'wait'>,
  signal?: AbortSignal,
) {
  let host: HostReport = await c.probeHost();
  const limit = Math.max(1, host.cores.perf + host.cores.eff) * VALIDITY_THRESHOLDS.maxLoadPerCore;
  let loadAvg1 = c.loadAvg1();
  let settleMs = 0;
  if (loadAvg1 > limit) {
    const start = c.now();
    while (loadAvg1 > limit && settleMs < 180_000) {
      signal?.throwIfAborted();
      await c.wait(Math.min(5000, 180_000 - settleMs), signal);
      settleMs = c.now() - start;
      loadAvg1 = c.loadAvg1();
    }
    host = await c.probeHost();
  }
  return { host, loadAvg1, settleMs };
}

const STATES: readonly string[] = THERMAL_STATES;

/**
 * Rank of a thermal state: nominal, unknown, fair, serious, critical. A `pmset` warning level
 * is throttling, so level 1 ranks with `serious` and higher ones from `critical` up.
 */
export function severity(state: string): number {
  if (state === 'nominal') return 0;
  const warning = /^warning-(\d+)$/.exec(state);
  if (warning) return 2 + Number(warning[1]);
  return 1 + Math.max(0, STATES.indexOf(state));
}

/** Start immediately, serialize probes and drain the final one during cleanup. */
export function monitorThermal(read: () => Promise<string>) {
  let thermalSamples = 0;
  let thermalWorst = 'nominal';
  let pending: Promise<void> | undefined;
  async function sample() {
    let state: string;
    try {
      state = await read();
    } catch {
      state = 'unknown';
    }
    thermalSamples++;
    if (severity(state) > severity(thermalWorst)) thermalWorst = state;
    pending = undefined;
  }
  pending = sample();
  const timer = setInterval(() => {
    pending ??= sample();
  }, 1000);
  return async (): Promise<ValidityReport['inRun']> => {
    clearInterval(timer);
    await pending;
    return { thermalWorst, thermalSamples };
  };
}
