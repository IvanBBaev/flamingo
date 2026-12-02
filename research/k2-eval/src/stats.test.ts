// P0-11 AC: McNemar on fixture tables matches hand-computed p-values. Each fixture shows the
// hand computation. Exact test: under H0 the n = b + c discordant pairs split as
// Binomial(n, 1/2), so p = min(1, 2 * sum_{i=0..min(b,c)} C(n, i) / 2^n).
// Chi-square test (continuity-corrected): chi2 = (|b - c| - 1)^2 / n, p = erfc(sqrt(chi2 / 2)).
import { describe, expect, it } from 'vitest';
import {
  differencePoints,
  erfc,
  mcnemarChiSquare,
  mcnemarExact,
  median,
  pairTable,
  tableSize,
} from './stats.ts';

describe('mcnemarExact (exact two-sided binomial)', () => {
  it('b = 8, c = 2: p = 0.109375', () => {
    // n = 10, k = min(b, c) = 2.
    // C(10,0) + C(10,1) + C(10,2) = 1 + 10 + 45 = 56; 2^10 = 1024.
    // p = 2 * 56 / 1024 = 112 / 1024 = 0.109375 (not significant at 0.05).
    expect(mcnemarExact(8, 2)).toBeCloseTo(0.109375, 12);
    expect(mcnemarExact(2, 8)).toBeCloseTo(0.109375, 12);
  });

  it('b = 12, c = 2: p = 0.012939453125', () => {
    // n = 14, k = 2. C(14,0) + C(14,1) + C(14,2) = 1 + 14 + 91 = 106; 2^14 = 16384.
    // p = 2 * 106 / 16384 = 212 / 16384 = 0.012939453125 (significant at 0.05).
    expect(mcnemarExact(12, 2)).toBeCloseTo(0.012939453125, 12);
  });

  it('b = 17, c = 5: p = 0.01690053939819336', () => {
    // n = 22, k = 5. C(22,0..5) = 1 + 22 + 231 + 1540 + 7315 + 26334 = 35443; 2^22 = 4194304.
    // p = 2 * 35443 / 4194304 = 70886 / 4194304 = 0.01690053939819336.
    expect(mcnemarExact(17, 5)).toBeCloseTo(0.01690053939819336, 12);
  });

  it('b = 6, c = 0: p = 0.03125 (all discordant pairs on one side)', () => {
    // n = 6, k = 0. C(6,0) / 2^6 = 1 / 64; p = 2 / 64 = 0.03125.
    expect(mcnemarExact(6, 0)).toBeCloseTo(0.03125, 12);
  });

  it('tie b = c = 5: p = 1', () => {
    // n = 10, k = 5. C(10,0..5) = 1 + 10 + 45 + 120 + 210 + 252 = 638; 2 * 638 / 1024 = 1.246...
    // which is capped at 1: a tie is no evidence for either arm.
    expect(mcnemarExact(5, 5)).toBe(1);
  });

  it('all concordant (b = c = 0): p = 1', () => {
    // n = 0: no discordant pair, the arms cannot be told apart.
    expect(mcnemarExact(0, 0)).toBe(1);
  });

  it('b = 1, c = 0: p = 1', () => {
    // n = 1, k = 0. 2 * C(1,0) / 2 = 1.
    expect(mcnemarExact(1, 0)).toBe(1);
  });

  it('stays finite for large tables', () => {
    // n = 400, b = c: p is capped at 1; b = 300, c = 100: far below 1e-20 but not 0.
    expect(mcnemarExact(200, 200)).toBe(1);
    const p = mcnemarExact(300, 100);
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(1e-20);
  });

  it('rejects counts that are not non-negative integers', () => {
    expect(() => mcnemarExact(-1, 2)).toThrow(RangeError);
    expect(() => mcnemarExact(1.5, 2)).toThrow(RangeError);
  });
});

describe('mcnemarChiSquare (continuity-corrected)', () => {
  it('b = 8, c = 2: chi2 = 2.5, p = 0.1138', () => {
    // (|8 - 2| - 1)^2 / 10 = 25 / 10 = 2.5; p = erfc(sqrt(1.25)) = 0.11384629800665803.
    const result = mcnemarChiSquare(8, 2);
    expect(result.statistic).toBeCloseTo(2.5, 12);
    expect(result.p).toBeCloseTo(0.11384629800665803, 6);
  });

  it('b = 12, c = 2: chi2 = 81 / 14, p = 0.0162', () => {
    // (|12 - 2| - 1)^2 / 14 = 81 / 14 = 5.785714285714286; p = 0.01615693126118132.
    const result = mcnemarChiSquare(12, 2);
    expect(result.statistic).toBeCloseTo(5.785714285714286, 12);
    expect(result.p).toBeCloseTo(0.01615693126118132, 6);
  });

  it('b = 17, c = 5: chi2 = 5.5, p = 0.0190', () => {
    // (|17 - 5| - 1)^2 / 22 = 121 / 22 = 5.5; p = erfc(sqrt(2.75)) = 0.019016473672300548.
    const result = mcnemarChiSquare(17, 5);
    expect(result.statistic).toBeCloseTo(5.5, 12);
    expect(result.p).toBeCloseTo(0.019016473672300548, 6);
  });

  it('tie and all-concordant: statistic 0, p = 1', () => {
    // b = c = 5: max(0, 0 - 1)^2 / 10 = 0; b = c = 0: no discordant pairs.
    expect(mcnemarChiSquare(5, 5)).toEqual({ statistic: 0, p: 1 });
    expect(mcnemarChiSquare(0, 0)).toEqual({ statistic: 0, p: 1 });
  });

  it('erfc matches known values', () => {
    expect(erfc(0)).toBeCloseTo(1, 6);
    expect(erfc(1)).toBeCloseTo(0.157299207050285, 6);
    expect(erfc(-1)).toBeCloseTo(1.842700792949715, 6);
  });
});

describe('pairTable, differencePoints and median', () => {
  it('counts the four cells task by task', () => {
    const x = [true, true, false, false, true];
    const y = [true, false, true, false, false];
    const table = pairTable(x, y);
    expect(table).toEqual({ bothPass: 1, onlyX: 2, onlyY: 1, bothFail: 1 });
    expect(tableSize(table)).toBe(5);
    // (b - c) / n * 100 = (2 - 1) / 5 * 100 = 20 points.
    expect(differencePoints(table)).toBeCloseTo(20, 12);
  });

  it('refuses bits of different lengths', () => {
    expect(() => pairTable([true], [])).toThrow(RangeError);
  });

  it('differencePoints of an empty table is 0', () => {
    expect(differencePoints(pairTable([], []))).toBe(0);
  });

  it('median of odd, even and empty lists', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
