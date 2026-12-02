// Paired statistics of the K2 gate (joint session CP7): the 2x2 table of two arms over the same
// tasks, McNemar's test, pass-rate difference in points and medians. Pure functions, no I/O.

/**
 * The 2x2 table of two arms X and Y over the same tasks (one pass/fail bit per task and arm):
 *
 * |          | Y pass         | Y fail         |
 * | -------- | -------------- | -------------- |
 * | X pass   | `bothPass` (a) | `onlyX` (b)    |
 * | X fail   | `onlyY` (c)    | `bothFail` (d) |
 *
 * `b` and `c` are the discordant pairs; McNemar's test looks only at them.
 */
export type PairTable = {
  readonly bothPass: number;
  readonly onlyX: number;
  readonly onlyY: number;
  readonly bothFail: number;
};

/** Number of paired tasks in the table. */
export function tableSize(table: PairTable): number {
  return table.bothPass + table.onlyX + table.onlyY + table.bothFail;
}

/** Builds the table from paired pass bits; `x[i]` and `y[i]` must be the same task. */
export function pairTable(x: readonly boolean[], y: readonly boolean[]): PairTable {
  if (x.length !== y.length) {
    throw new RangeError(`paired bits differ in length: ${x.length} vs ${y.length}`);
  }
  let bothPass = 0;
  let onlyX = 0;
  let onlyY = 0;
  let bothFail = 0;
  x.forEach((xPass, index) => {
    const yPass = y[index] === true;
    if (xPass && yPass) bothPass += 1;
    else if (xPass) onlyX += 1;
    else if (yPass) onlyY += 1;
    else bothFail += 1;
  });
  return { bothPass, onlyX, onlyY, bothFail };
}

function assertCount(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
  }
}

/** ln(n!) by summation; exact enough for the table sizes K2 uses (n in the hundreds). */
function logFactorial(n: number): number {
  let sum = 0;
  for (let k = 2; k <= n; k += 1) sum += Math.log(k);
  return sum;
}

/**
 * McNemar's exact test (the default): two-sided exact binomial test on the discordant pairs.
 * Under H0 the `b + c` discordant pairs split as Binomial(b + c, 1/2), so
 * `p = min(1, 2 * P(X <= min(b, c)))`. With no discordant pairs (`b + c = 0`) the arms cannot
 * be told apart and `p = 1`. Summed in log space, so large `n` does not underflow.
 */
export function mcnemarExact(b: number, c: number): number {
  assertCount('b', b);
  assertCount('c', c);
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  const logN = logFactorial(n);
  const logHalfN = n * Math.log(0.5);
  const terms: number[] = [];
  for (let i = 0; i <= k; i += 1) {
    terms.push(logN - logFactorial(i) - logFactorial(n - i) + logHalfN);
  }
  const max = Math.max(...terms);
  const tail = Math.exp(max) * terms.reduce((sum, term) => sum + Math.exp(term - max), 0);
  return Math.min(1, 2 * tail);
}

export type ChiSquareResult = {
  /** `(max(0, |b - c| - 1))^2 / (b + c)`; 0 when there are no discordant pairs. */
  readonly statistic: number;
  readonly p: number;
};

/**
 * McNemar's chi-square test with Edwards' continuity correction, one degree of freedom:
 * `chi2 = (max(0, |b - c| - 1))^2 / (b + c)` and `p = P(chi2_1 >= chi2) = erfc(sqrt(chi2 / 2))`.
 * The large-sample approximation; reported next to the exact test, never instead of it.
 */
export function mcnemarChiSquare(b: number, c: number): ChiSquareResult {
  assertCount('b', b);
  assertCount('c', c);
  const n = b + c;
  if (n === 0) return { statistic: 0, p: 1 };
  const statistic = Math.max(0, Math.abs(b - c) - 1) ** 2 / n;
  return { statistic, p: Math.min(1, erfc(Math.sqrt(statistic / 2))) };
}

/**
 * Complementary error function, Chebyshev fit from Numerical Recipes (`erfcc`): fractional
 * error below 1.2e-7 everywhere, which is plenty for a reported p-value.
 */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const poly =
    -z * z -
    1.26551223 +
    t *
      (1.00002368 +
        t *
          (0.37409196 +
            t *
              (0.09678418 +
                t *
                  (-0.18628806 +
                    t *
                      (0.27886807 +
                        t *
                          (-1.13520398 +
                            t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))));
  const value = t * Math.exp(poly);
  return x >= 0 ? value : 2 - value;
}

/** Pass rate of X minus pass rate of Y, in percentage points: `(b - c) / n * 100`. */
export function differencePoints(table: PairTable): number {
  const n = tableSize(table);
  return n === 0 ? 0 : ((table.onlyX - table.onlyY) / n) * 100;
}

/** Median; the mean of the two middle values for an even count; `null` for no values. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] as number;
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] as number) + upper) / 2;
}
