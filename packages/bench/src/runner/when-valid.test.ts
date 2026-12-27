import type { HostReport } from '@memfit/contracts';
import { describe, expect, it } from 'vitest';
import { validityPhase } from '../phases/validity/index.ts';
import type { BenchFlags } from './types.ts';
import { PreflightTimeoutError, waitUntilValid } from './when-valid.ts';

const FLAGS: BenchFlags = {
  recipe: 'r.json',
  model: 'm.gguf',
  ctx: 4096,
  reps: 1,
  parity: false,
  out: 'out',
};
const HOST = {
  power: 'ac',
  thermal: 'nominal',
  swapUsedBytes: 0,
  cores: { perf: 4, eff: 6, gpu: 10 },
} as HostReport;

/** A fake clock that only `wait` moves; `loads` is the load of each poll, the last one stays. */
function fakes(loads: readonly number[], host: Partial<HostReport> = {}) {
  const waits: number[] = [];
  const warnings: string[] = [];
  let now = 0;
  let poll = 0;
  return {
    waits,
    warnings,
    probeHost: () => Promise.resolve({ ...HOST, ...host }),
    validity: validityPhase,
    freeMemory: () => 12 * 2 ** 30,
    loadAvg1: () => loads[Math.min(poll++, loads.length - 1)] ?? 0,
    now: () => now,
    wait: (ms: number, signal?: AbortSignal) => {
      signal?.throwIfAborted();
      waits.push(ms);
      now += ms;
      return Promise.resolve();
    },
    warn: (message: string) => void warnings.push(message),
  };
}

describe('--when-valid (P0-62)', () => {
  it('AC4: waits while a check fails, names it once and returns when it passes', async () => {
    const c = fakes([3.1, 4.2, 1]);
    await waitUntilValid(c, FLAGS, 'sustained', 5);
    expect(c.waits).toEqual([15_000, 15_000]);
    expect(c.warnings).toEqual([
      'waiting up to 5 min for a valid pre-flight: background load 3.10 above 2.50 (10 cores)',
      'the pre-flight is valid now, starting',
    ]);
  });

  it('says nothing and does not wait on a quiet host', async () => {
    const c = fakes([0]);
    await waitUntilValid(c, FLAGS, 'sustained', 5);
    expect([c.waits, c.warnings]).toEqual([[], []]);
  });

  it('AC4: gives up at the limit and names what still fails', async () => {
    const c = fakes([0], { power: 'battery' });
    await expect(waitUntilValid(c, FLAGS, 'sustained', 1)).rejects.toThrow(
      new PreflightTimeoutError(
        'the pre-flight is still INVALID after 1 min, nothing was measured: on battery',
      ),
    );
    expect(c.waits).toEqual([15_000, 15_000, 15_000, 15_000]);
  });

  it('names the checks again when another one fails', async () => {
    const c = fakes([3.1, 0, 0]);
    let calls = 0;
    const thermal = () => (['nominal', 'serious', 'nominal'] as const)[calls++] ?? 'nominal';
    await waitUntilValid(
      { ...c, probeHost: () => Promise.resolve({ ...HOST, thermal: thermal() }) },
      FLAGS,
      'sustained',
      5,
    );
    expect(c.warnings.map((line) => line.split(': ')[1])).toEqual([
      'background load 3.10 above 2.50 (10 cores)',
      'thermal',
      undefined,
    ]);
  });

  it('stops waiting on the signal', async () => {
    const c = fakes([9]);
    const stop = new AbortController();
    const wait = (ms: number, signal?: AbortSignal) => {
      stop.abort(new Error('stopped'));
      return c.wait(ms, signal);
    };
    const waiting = waitUntilValid({ ...c, wait }, FLAGS, 'sustained', 5, stop.signal);
    await expect(waiting).rejects.toThrow('stopped');
  });

  it('does not start on a pre-flight that did not run', async () => {
    const c = fakes([0]);
    const validity = () => Promise.resolve({ status: 'not-run', reason: 'no probe' } as const);
    const waiting = waitUntilValid({ ...c, validity }, FLAGS, 'sustained', 1);
    await expect(waiting).rejects.toThrow('no probe');
  });
});
