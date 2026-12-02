import { isDeepStrictEqual } from 'node:util';
import type { TokenLogprob } from '../../client/index.ts';

/** What one parity request produced: the streamed pieces and, if the engine gives them, logprobs. */
export type ParityOutput = {
  /** Content of every streamed content event (one per token for token-by-token engines). */
  readonly pieces: readonly string[];
  readonly logprobs: readonly TokenLogprob[] | null;
};

/** The comparison of one set of parity outputs against a reference set (same prompts, same order). */
export type ParityComparison = {
  /** Shortest identical token prefix over the prompts. */
  readonly agreementTokens: number;
  /** Matching positions over all positions (the longer side of each prompt), in %. */
  readonly top1AgreementPct: number;
  /** Every token identical and, where both sides have them, every logprob identical. */
  readonly identical: boolean;
  /** Mean KL(reference ‖ run) over the compared positions; only where both sides have logprobs. */
  readonly klMean?: number;
  /** Perplexity change of the run against the reference on the shared prefix, in %. */
  readonly pplDeltaPct?: number;
};

/** Probabilities below this are clamped before taking a log, so a missing token stays finite. */
export const KL_EPSILON = 1e-10;

type Alternative = { readonly token: string; readonly logprob: number };

/** The alternatives of a position; the chosen token alone if the engine sent no top list. */
function alternatives(position: TokenLogprob): readonly Alternative[] {
  const seen = new Set<string>();
  const list: Alternative[] = [];
  for (const alt of position.top.length > 0 ? position.top : [position]) {
    if (seen.has(alt.token)) continue;
    seen.add(alt.token);
    list.push({ token: alt.token, logprob: alt.logprob });
  }
  return list;
}

/** Normalises masses that should sum to 1 but may exceed it (engines round top-k logprobs). */
function normalise(masses: number[]): number[] {
  const total = masses.reduce((sum, mass) => sum + mass, 0);
  return total > 0 ? masses.map((mass) => mass / total) : masses;
}

/**
 * KL(P ‖ Q) in nats for one token position, where P is the reference and Q the run under test
 * (the direction of llama.cpp's KL-divergence statistic: expectation under the reference).
 *
 * Engines only return the top-k alternatives, so both distributions are coarsened onto the
 * same partition: one bucket per token in the reference's top-k, plus one `rest` bucket.
 * - P: `p(t) = exp(logprob)` for the reference's top-k; `p(rest) = max(0, 1 - Σ p(t))`.
 * - Q: `q(t) = exp(logprob)` when `t` is in the run's top-k. A reference token missing from the
 *   run's top-k gets an equal share of the run's unlisted mass `r = max(0, 1 - Σ run top-k)`:
 *   `q(t) = r / (m + 1)`, `m` = number of missing tokens; the `+ 1` leaves a share for every
 *   other unlisted token. `q(rest) = max(0, 1 - Σ q(t))`, which also holds the run's own
 *   top-k tokens that the reference did not list.
 * - Both are normalised to sum to 1 (only changes anything when rounded masses exceed 1).
 * - Buckets with `p = 0` add nothing; `q` is clamped to `KL_EPSILON` before the log.
 */
export function klTopK(reference: TokenLogprob, run: TokenLogprob): number {
  const support = alternatives(reference);
  const runTop = new Map(alternatives(run).map((alt) => [alt.token, Math.exp(alt.logprob)]));

  const p = support.map((alt) => Math.exp(alt.logprob));
  const pListed = p.reduce((sum, mass) => sum + mass, 0);
  const pBuckets = normalise([...p, Math.max(0, 1 - pListed)]);

  let runListed = 0;
  for (const mass of runTop.values()) runListed += mass;
  const unlisted = Math.max(0, 1 - runListed);
  const missing = support.filter((alt) => !runTop.has(alt.token)).length;
  const q = support.map((alt) => runTop.get(alt.token) ?? unlisted / (missing + 1));
  const qListed = q.reduce((sum, mass) => sum + mass, 0);
  const qBuckets = normalise([...q, Math.max(0, 1 - qListed)]);

  let kl = 0;
  for (const [i, pi] of pBuckets.entries()) {
    if (pi <= 0) continue;
    kl += pi * Math.log(pi / Math.max(qBuckets[i] ?? 0, KL_EPSILON));
  }
  // Rounding can leave a tiny negative value for identical distributions.
  return Math.max(0, kl);
}

/** Tokens of an output: the logprob tokens when `useLogprobs`, the streamed pieces otherwise. */
export function parityTokens(output: ParityOutput, useLogprobs: boolean): readonly string[] {
  return useLogprobs && output.logprobs !== null
    ? output.logprobs.map((entry) => entry.token)
    : output.pieces;
}

/** True when every output on both sides carries logprobs. */
export function bothHaveLogprobs(
  reference: readonly ParityOutput[],
  run: readonly ParityOutput[],
): boolean {
  return [...reference, ...run].every((output) => output.logprobs !== null);
}

/** Number of tokens over all outputs, in the form the comparison will use. */
export function countParityTokens(outputs: readonly ParityOutput[], useLogprobs: boolean): number {
  return outputs.reduce((sum, output) => sum + parityTokens(output, useLogprobs).length, 0);
}

/**
 * Compares `run` against `reference`, prompt by prompt (both in `PARITY_PROMPTS` order).
 *
 * - Agreement length of a prompt: leading tokens equal on both sides; the report keeps the
 *   shortest over the prompts (the earliest divergence).
 * - Top-1 agreement: positions where both sides chose the same token, over the longer side's
 *   length, pooled over the prompts. At temperature 0 the chosen token is each side's top-1.
 * - KL: positions `0 … agreement` of each prompt (the first divergent position included),
 *   because only there both sides are conditioned on the same prefix.
 * - PPL delta: positions before the divergence, where both chose the same token, so the two
 *   logprobs belong to the same token: `100 · (exp(-mean run) / exp(-mean ref) - 1)`.
 */
export function compareOutputs(
  reference: readonly ParityOutput[],
  run: readonly ParityOutput[],
): ParityComparison {
  if (reference.length !== run.length) {
    throw new Error(`parity: ${run.length} outputs against ${reference.length} reference outputs`);
  }
  const useLogprobs = bothHaveLogprobs(reference, run);
  let agreementTokens = Number.POSITIVE_INFINITY;
  let matches = 0;
  let positions = 0;
  let identical = true;
  let klSum = 0;
  let klCount = 0;
  let refLogprobSum = 0;
  let runLogprobSum = 0;
  let pplCount = 0;

  for (const [i, refOutput] of reference.entries()) {
    const runOutput = run[i] as ParityOutput;
    const a = parityTokens(refOutput, useLogprobs);
    const b = parityTokens(runOutput, useLogprobs);
    const shared = Math.min(a.length, b.length);
    let agree = 0;
    while (agree < shared && a[agree] === b[agree]) agree += 1;
    agreementTokens = Math.min(agreementTokens, agree);
    for (let k = 0; k < shared; k += 1) if (a[k] === b[k]) matches += 1;
    positions += Math.max(a.length, b.length);
    if (!isDeepStrictEqual(a, b)) identical = false;
    if (!useLogprobs) continue;

    const refLogprobs = refOutput.logprobs ?? [];
    const runLogprobs = runOutput.logprobs ?? [];
    if (!isDeepStrictEqual(refLogprobs, runLogprobs)) identical = false;
    for (let k = 0; k <= agree && k < shared; k += 1) {
      klSum += klTopK(refLogprobs[k] as TokenLogprob, runLogprobs[k] as TokenLogprob);
      klCount += 1;
    }
    for (let k = 0; k < agree; k += 1) {
      refLogprobSum += (refLogprobs[k] as TokenLogprob).logprob;
      runLogprobSum += (runLogprobs[k] as TokenLogprob).logprob;
      pplCount += 1;
    }
  }

  const comparison: {
    agreementTokens: number;
    top1AgreementPct: number;
    identical: boolean;
    klMean?: number;
    pplDeltaPct?: number;
  } = {
    agreementTokens: Number.isFinite(agreementTokens) ? agreementTokens : 0,
    top1AgreementPct: positions === 0 ? 100 : (100 * matches) / positions,
    identical,
  };
  if (klCount > 0) comparison.klMean = klSum / klCount;
  if (pplCount > 0) {
    const refPpl = Math.exp(-refLogprobSum / pplCount);
    const runPpl = Math.exp(-runLogprobSum / pplCount);
    comparison.pplDeltaPct = 100 * (runPpl / refPpl - 1);
  }
  return comparison;
}
