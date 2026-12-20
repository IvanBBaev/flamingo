import { expect, it, vi } from 'vitest';
import { monitorThermal } from './evidence.ts';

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
