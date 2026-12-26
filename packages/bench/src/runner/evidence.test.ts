import { expect, it, vi } from 'vitest';
import type { HostReport } from '@memfit/contracts';
import { monitorThermal, settle, severity } from './evidence.ts';

it('retains a transient warning and stops polling after cleanup', async () => {
  vi.useFakeTimers();
  try {
    const read = vi
      .fn()
      .mockResolvedValue('nominal')
      .mockResolvedValueOnce('nominal')
      .mockResolvedValueOnce('warning-1');
    const stop = monitorThermal(read);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await stop()).toEqual({ thermalWorst: 'warning-1', thermalSamples: 3 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

it('orders the thermal states of both sources (P0-60)', async () => {
  const rising = ['nominal', 'unknown', 'fair', 'serious', 'critical'];
  expect(rising.toSorted((a, b) => severity(b) - severity(a))).toEqual(rising.toReversed());
  expect(severity('warning-1')).toBe(severity('serious'));
  expect(severity('warning-3')).toBeGreaterThan(severity('critical'));

  vi.useFakeTimers();
  try {
    const read = vi.fn().mockResolvedValue('nominal');
    for (const state of ['fair', 'critical', 'serious']) read.mockResolvedValueOnce(state);
    const stop = monitorThermal(read);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await stop()).toEqual({ thermalWorst: 'critical', thermalSamples: 4 });
  } finally {
    vi.useRealTimers();
  }
});

const GIB = 2 ** 30;

/** A host whose available memory is read from `memory`, one value per probe; the last stays. */
function settleFakes(memory: (number | null | undefined)[], load: number[] = [0]) {
  let clock = 0;
  const warnings: string[] = [];
  const next = <T>(values: T[]): T => (values.length > 1 ? values.shift()! : values[0]!);
  const c = {
    probeHost: () => {
      const availableBytes = next(memory);
      return Promise.resolve({
        cores: { perf: 4, eff: 6, gpu: 10 },
        ...(availableBytes === undefined ? {} : { availableBytes }),
      } as HostReport);
    },
    loadAvg1: () => next(load),
    now: () => clock,
    wait: (ms: number) => {
      clock += ms;
      return Promise.resolve();
    },
    warn: (message: string) => void warnings.push(message),
  };
  return { c, warnings };
}

it('AC4: waits until the memory of the first workload is back', async () => {
  const { c, warnings } = settleFakes([16 * GIB, 4 * GIB, 12 * GIB, 15.5 * GIB]);
  const baseline = {};
  expect((await settle(c, undefined, baseline)).settleMs).toBe(0);
  expect(baseline).toEqual({ bytes: 16 * GIB });
  const second = await settle(c, undefined, baseline);
  expect(second).toMatchObject({ settleMs: 10_000, host: { availableBytes: 15.5 * GIB } });
  expect(baseline).toEqual({ bytes: 16 * GIB });
  expect(warnings).toEqual([]);
});

it('AC4: warns when the memory is not back after the limit', async () => {
  const { c, warnings } = settleFakes([4 * GIB]);
  const { settleMs } = await settle(c, undefined, { bytes: 16 * GIB });
  expect(settleMs).toBe(180_000);
  expect(warnings).toEqual([
    'available memory is still 12288 MiB below its value before the first workload after 180 s; ' +
      'the engine before may not be gone',
  ]);
});

it('does not wait for memory a host report does not tell', async () => {
  for (const unknown of [null, undefined]) {
    const { c, warnings } = settleFakes([unknown]);
    expect((await settle(c, undefined, { bytes: 16 * GIB })).settleMs).toBe(0);
    const baseline = {};
    await settle(c, undefined, baseline);
    expect(baseline).toEqual({});
    expect(warnings).toEqual([]);
  }
});

it('waits for load and memory within one limit', async () => {
  const { c, warnings } = settleFakes([16 * GIB, 4 * GIB], [100, 100, 0]);
  const { settleMs, loadAvg1 } = await settle(c, undefined, { bytes: 16 * GIB });
  expect({ settleMs, loadAvg1 }).toEqual({ settleMs: 180_000, loadAvg1: 0 });
  expect(warnings).toHaveLength(1);
});
