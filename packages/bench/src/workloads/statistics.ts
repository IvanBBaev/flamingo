/** Fixed sample sizes. The scientific profile targets a median rank within
 * ten percentile points with at least 95% coverage under independent sampling.
 * Never stop early based on observed performance. */
export const PROFILES = { quick: 3, standard: 9, scientific: 100 } as const;

export function median(values: readonly number[]) {
  if (!values.length) throw new Error('Empty sample');
  const sorted = [...values].sort((a, b) => a - b);
  return (
    (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2
  );
}

/** Exact two-sided, distribution-free median interval for a fixed independent
 * sample. Each tail has probability at most .025 under Binomial(n, 1/2).
 * No finite interval at this confidence is available for fewer than six draws. */
export function medianInterval(values: readonly number[]) {
  const n = values.length;
  if (n < 6) return null;
  let logMass = -n * Math.LN2;
  let tail = 0;
  let rank = 0;
  while (rank < n / 2) {
    const p = Math.exp(logMass);
    if (tail + p > 0.025) break;
    tail += p;
    logMass += Math.log((n - rank) / (rank + 1));
    rank++;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return { low: sorted[rank - 1]!, high: sorted[n - rank]!, coverage: 1 - 2 * tail };
}

export function distribution(values: readonly number[]) {
  const center = median(values);
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  return {
    n: values.length,
    median: center,
    mad: median(values.map((v) => Math.abs(v - center))),
    variance:
      values.length > 1
        ? values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1)
        : null,
    median95: medianInterval(values),
  };
}

export type Latency = {
  ttftMs: number;
  totalMs: number;
  interTokenMs: number | null;
  degradationPct: number | null;
};
export function latency(ttftMs: number, totalMs: number, times: readonly number[]): Latency {
  const gaps = times.slice(1).map((t, i) => t - times[i]!);
  const width = Math.floor(gaps.length / 4);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const early = width ? mean(gaps.slice(0, width)) : 0;
  const late = width ? mean(gaps.slice(-width)) : 0;
  return {
    ttftMs,
    totalMs,
    interTokenMs: gaps.length ? median(gaps) : null,
    degradationPct: early > 0 && late > 0 ? 100 * (1 - early / late) : null,
  };
}

export function latencySummary(rows: Latency[], sustained: boolean) {
  const ttft = rows.map((r) => r.ttftMs).sort((a, b) => a - b);
  // Require at least five observations for the median and two in the upper tail.
  const percentile = (q: number, min: number) =>
    ttft.length >= min ? ttft[Math.ceil(q * ttft.length) - 1]! : null;
  const inter = rows.flatMap((r) => r.interTokenMs ?? []);
  const drop = rows.flatMap((r) => r.degradationPct ?? []);
  return {
    ttftMs: {
      p50: ttft.length >= 5 ? median(ttft) : null,
      p90: percentile(0.9, 20),
      p95: percentile(0.95, 40),
    },
    interTokenMedianMs: inter.length ? median(inter) : null,
    sustainedDropPct: sustained && drop.length ? median(drop) : null,
    // A usable answer is the complete, validated response, timed from request submission.
    usableAnswerMedianMs: median(rows.map((r) => r.totalMs)),
  };
}
