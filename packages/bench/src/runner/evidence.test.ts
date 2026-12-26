import { expect, it, vi } from 'vitest';
import { monitorThermal, severity } from './evidence.ts';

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
