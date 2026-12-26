import { setTimeout as delay } from 'node:timers/promises';
import type { HostReport, ValidityReport } from '@memfit/contracts';
import { THERMAL_STATES } from '@memfit/host-probe';
import { VALIDITY_THRESHOLDS } from '../phases/validity/index.ts';
import type { BenchCollaborators } from './index.ts';

export const waitForPoll = async (ms: number, signal?: AbortSignal): Promise<void> => {
  await delay(ms, undefined, { signal });
};

/** The longest wait for a quiet host before one workload. */
const SETTLE_LIMIT_MS = 180_000;
const MIB = 2 ** 20;
/** How much less memory than before the first workload still counts as given back. */
const MEMORY_SLACK_BYTES = 512 * MIB;

/** Available memory before the first workload; the settle waits of one bench share it. */
export type MemoryBaseline = { bytes?: number };

/**
 * Waits before a launch, at most three minutes, until the load is low and the memory of the
 * engine before is back. A host report without `availableBytes` is not waited for. The host is
 * probed again after each wait.
 */
export async function settle(
  c: Pick<BenchCollaborators, 'probeHost' | 'loadAvg1' | 'now' | 'wait' | 'warn'>,
  signal?: AbortSignal,
  baseline: MemoryBaseline = {},
) {
  let host: HostReport = await c.probeHost();
  const limit = Math.max(1, host.cores.perf + host.cores.eff) * VALIDITY_THRESHOLDS.maxLoadPerCore;
  const missing = () =>
    Math.max(0, (baseline.bytes ?? 0) - (host.availableBytes ?? Number.POSITIVE_INFINITY));
  let loadAvg1 = c.loadAvg1();
  let settleMs = 0;
  const start = c.now();
  while ((loadAvg1 > limit || missing() > MEMORY_SLACK_BYTES) && settleMs < SETTLE_LIMIT_MS) {
    signal?.throwIfAborted();
    await c.wait(Math.min(5000, SETTLE_LIMIT_MS - settleMs), signal);
    settleMs = c.now() - start;
    loadAvg1 = c.loadAvg1();
    if (loadAvg1 <= limit || settleMs >= SETTLE_LIMIT_MS) host = await c.probeHost();
  }
  if (missing() > MEMORY_SLACK_BYTES) {
    c.warn(
      `available memory is still ${Math.round(missing() / MIB)} MiB below its value before the ` +
        `first workload after ${Math.round(settleMs / 1000)} s; the engine before may not be gone`,
    );
  }
  if (typeof host.availableBytes === 'number') baseline.bytes ??= host.availableBytes;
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
