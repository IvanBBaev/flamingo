import { describe, expect, it } from 'vitest';
import { ballastBytes, capBytesOf, GIB, MIB, parseMemorySnapshot } from './ballast-size.ts';
import { vmStatText } from './fakes.ts';

describe('ballast size', () => {
  it('AC2: is RAM − N − baseline', () => {
    expect(ballastBytes(24 * GIB, 12 * GIB, 5 * GIB)).toBe(7 * GIB);
    expect(ballastBytes(64 * GIB, capBytesOf(20), 9 * GIB + 512 * MIB)).toBe(34 * GIB + 512 * MIB);
  });

  it('AC2: is floored to whole MiB', () => {
    expect(ballastBytes(24 * GIB, 12 * GIB, 5 * GIB + 1)).toBe(7 * GIB - MIB);
    expect(ballastBytes(24 * GIB, 12 * GIB, 5 * GIB + MIB - 1)).toBe(7 * GIB - MIB);
  });

  it('AC2: is 0 when less than the cap is free already', () => {
    expect(ballastBytes(24 * GIB, 20 * GIB, 4 * GIB)).toBe(0);
    expect(ballastBytes(24 * GIB, 20 * GIB, 6 * GIB)).toBe(0);
    expect(ballastBytes(16 * GIB, 24 * GIB, 0)).toBe(0);
  });

  it('AC2: rejects negative and non-finite inputs', () => {
    expect(() => ballastBytes(-1, GIB, 0)).toThrow(RangeError);
    expect(() => ballastBytes(24 * GIB, Number.NaN, 0)).toThrow(RangeError);
    expect(() => ballastBytes(24 * GIB, GIB, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('converts --enforced GB like the runner capMib (1 GB = 1024 MiB)', () => {
    expect(capBytesOf(12)).toBe(12 * GIB);
    expect(capBytesOf(0.5)).toBe(512 * MIB);
    expect(capBytesOf(1.0001)).toBe(1024 * MIB);
    expect(() => capBytesOf(0)).toThrow(RangeError);
    expect(() => capBytesOf(-2)).toThrow(RangeError);
  });

  it('AC2: takes the baseline from vm_stat (app + wired + compressor)', () => {
    const snapshot = parseMemorySnapshot(
      vmStatText({ wired: 100_000, anonymous: 250_000, purgeable: 50_000, compressor: 20_000 }),
    );
    expect(snapshot).toEqual({
      pageSize: 16_384,
      wiredBytes: 100_000 * 16_384,
      baselineBytes: (200_000 + 100_000 + 20_000) * 16_384,
    });
    expect(ballastBytes(24 * GIB, 12 * GIB, snapshot?.baselineBytes ?? 0)).toBe(
      Math.floor((12 * GIB - 320_000 * 16_384) / MIB) * MIB,
    );
  });

  it('falls back to active pages and returns null when a required line is missing', () => {
    const old = vmStatText({ wired: 10, anonymous: 0 }).replace(/^Anonymous pages:.*\n/m, '');
    expect(parseMemorySnapshot(old)?.baselineBytes).toBe((200_000 + 10) * 16_384);
    const noWired = vmStatText({ wired: 10, anonymous: 5 }).replace(/^Pages wired down:.*\n/m, '');
    expect(parseMemorySnapshot(noWired)).toBeNull();
    expect(parseMemorySnapshot('')).toBeNull();
  });
});
