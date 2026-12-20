import { expect, it } from 'vitest';
import { distribution, latency, latencySummary, medianInterval, PROFILES } from './statistics.ts';

it('reports sample variance, MAD and no misleading small-sample interval', () => {
  expect(distribution([1, 2, 3])).toEqual({ n: 3, median: 2, mad: 1, variance: 1, median95: null });
  expect(distribution([1]).variance).toBeNull();
  expect(medianInterval([1, 2, 3, 4, 5, 6])).toEqual({ low: 1, high: 6, coverage: 0.96875 });
});

it('checks fixed-size median interval coverage over all possible sign counts', () => {
  for (const n of [6, PROFILES.standard, PROFILES.scientific]) {
    const ci = medianInterval(Array.from({ length: n }, (_, i) => i))!;
    let covered = 0;
    let choose = 1;
    for (let below = 0; below <= n; below++) {
      if (below > ci.low && below <= ci.high) covered += choose / 2 ** n;
      choose = (choose * (n - below)) / (below + 1);
    }
    expect(covered).toBeGreaterThanOrEqual(0.95);
    expect(ci.coverage).toBeCloseTo(covered, 10);
    if (n === 100) expect(ci.low + 1).toBeGreaterThanOrEqual(40);
  }
});

it('reserves upper percentiles for adequate samples and measures sustained slowdown', () => {
  const request = latency(4, 30, [4, 6, 8, 10, 12, 16, 20, 24, 28]);
  const summary = (n: number) =>
    latencySummary(
      Array.from({ length: n }, (_, i) => ({ ...request, ttftMs: i + 1 })),
      true,
    );
  expect(summary(3).ttftMs).toEqual({ p50: null, p90: null, p95: null });
  expect(summary(20).ttftMs).toEqual({ p50: 10.5, p90: 18, p95: null });
  expect(summary(40)).toMatchObject({
    ttftMs: { p95: 38 },
    interTokenMedianMs: 3,
    sustainedDropPct: 50,
    usableAnswerMedianMs: 30,
  });
});
