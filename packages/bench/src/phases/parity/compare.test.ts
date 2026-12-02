import { describe, expect, it } from 'vitest';
import { parityReportSchema, type ParityReport } from '@memfit/contracts';
import type { TokenLogprob } from '../../client/index.ts';
import { compareOutputs, klTopK, type ParityOutput } from './compare.ts';
import { formatParity } from './format.ts';

/**
 * KL fixture, position 0 (top-2 lists, so both sides have unlisted mass):
 *
 *   reference top-k: A = 0.5, B = 0.3              -> P = { A: 0.5, B: 0.3, rest: 0.2 }
 *   run top-k:       A = 0.4, C = 0.4              -> run's unlisted mass r = 1 - 0.8 = 0.2
 *   B is missing from the run's top-k (m = 1)      -> q(B) = r / (m + 1) = 0.1
 *                                                  -> Q = { A: 0.4, B: 0.1, rest: 1 - 0.5 = 0.5 }
 *   (C is not in the reference's top-k, so it lands in Q's rest bucket.)
 *
 *   KL(P ‖ Q) = 0.5 ln(0.5 / 0.4) + 0.3 ln(0.3 / 0.1) + 0.2 ln(0.2 / 0.5)
 *             = 0.5 · 0.2231435513 + 0.3 · 1.0986122887 + 0.2 · (-0.9162907319)
 *             = 0.1115717757 + 0.3295836866 - 0.1832581464
 *             = 0.2578973159
 *
 * Position 1 is the same distribution on both sides (A = 0.8), so its KL is 0 and the mean
 * over the two compared positions is 0.2578973159 / 2 = 0.1289486579.
 *
 * PPL on the shared prefix (both chose A at positions 0 and 1):
 *   reference: exp(-(ln 0.5 + ln 0.8) / 2) = 0.40^(-1/2)
 *   run:       exp(-(ln 0.4 + ln 0.8) / 2) = 0.32^(-1/2)
 *   delta = 100 · (sqrt(0.40 / 0.32) - 1) = 100 · (sqrt(1.25) - 1) = 11.8033988750 %
 */
const HAND_KL_POSITION_0 = 0.2578973159;
const HAND_KL_MEAN = 0.1289486579;
const HAND_PPL_DELTA_PCT = 11.803398875;

const position = (token: string, top: Record<string, number>): TokenLogprob => ({
  token,
  logprob: Math.log(top[token] ?? Number.NaN),
  top: Object.entries(top).map(([alt, p]) => ({ token: alt, logprob: Math.log(p) })),
});

const REF_0 = position('A', { A: 0.5, B: 0.3 });
const RUN_0 = position('A', { A: 0.4, C: 0.4 });
const SAME_1 = position('A', { A: 0.8 });

const output = (logprobs: TokenLogprob[] | null, pieces?: string[]): ParityOutput => ({
  pieces: pieces ?? (logprobs ?? []).map((entry) => entry.token),
  logprobs,
});

describe('parity comparison', () => {
  it('AC3: KL on the fixture matches the hand-computed value to 1e-6', () => {
    expect(Math.abs(klTopK(REF_0, RUN_0) - HAND_KL_POSITION_0)).toBeLessThan(1e-6);
    expect(klTopK(SAME_1, SAME_1)).toBe(0);
    const comparison = compareOutputs([output([REF_0, SAME_1])], [output([RUN_0, SAME_1])]);
    expect(Math.abs((comparison.klMean ?? Number.NaN) - HAND_KL_MEAN)).toBeLessThan(1e-6);
    expect(Math.abs((comparison.pplDeltaPct ?? Number.NaN) - HAND_PPL_DELTA_PCT)).toBeLessThan(
      1e-6,
    );
    expect(comparison).toMatchObject({
      agreementTokens: 2,
      top1AgreementPct: 100,
      identical: false,
    });
  });

  it('KL direction is reference to run (it is not symmetric)', () => {
    expect(Math.abs(klTopK(REF_0, RUN_0) - klTopK(RUN_0, REF_0))).toBeGreaterThan(1e-3);
  });

  it('includes the first divergent position in KL but not in PPL', () => {
    const ref = output([SAME_1, position('A', { A: 0.6, B: 0.3 }), SAME_1]);
    const run = output([SAME_1, position('B', { B: 0.6, A: 0.3 }), SAME_1]);
    const comparison = compareOutputs([ref], [run]);
    expect(comparison.agreementTokens).toBe(1);
    // Positions 0 and 2 match, position 1 does not.
    expect(comparison.top1AgreementPct).toBeCloseTo((100 * 2) / 3, 10);
    // KL over positions 0 and 1: (0 + KL at position 1) / 2.
    const atDivergence = klTopK(
      position('A', { A: 0.6, B: 0.3 }),
      position('B', { B: 0.6, A: 0.3 }),
    );
    expect(atDivergence).toBeGreaterThan(0);
    expect(comparison.klMean).toBeCloseTo(atDivergence / 2, 12);
    // PPL only over position 0, where both sides are identical.
    expect(comparison.pplDeltaPct).toBe(0);
  });

  it('agreement is the shortest identical prefix over the prompts; length mismatch counts', () => {
    const comparison = compareOutputs(
      [output(null, ['a', 'b', 'c', 'd']), output(null, ['x', 'y'])],
      [output(null, ['a', 'b', 'c', 'd']), output(null, ['x', 'y', 'z'])],
    );
    expect(comparison.agreementTokens).toBe(2);
    expect(comparison.top1AgreementPct).toBeCloseTo((100 * 6) / 7, 10);
    expect(comparison.identical).toBe(false);
  });

  it('without logprobs on either side KL and PPL delta are absent, not 0', () => {
    const comparison = compareOutputs(
      [output([REF_0, SAME_1])],
      [output(null, [RUN_0.token, SAME_1.token])],
    );
    expect('klMean' in comparison).toBe(false);
    expect('pplDeltaPct' in comparison).toBe(false);
    expect(comparison.identical).toBe(true);
  });

  it('formats a report without logprobs as KL: n/a', () => {
    const report: ParityReport = {
      mode: 'bit-exact',
      referenceRecordId: 'a'.repeat(64),
      agreementTokens: 64,
      top1AgreementPct: 100,
      aaBoundPct: 0,
      pass: true,
    };
    expect(parityReportSchema.parse(report)).toEqual(report);
    const line = formatParity(report);
    expect(line).toContain('KL: n/a');
    expect(line).toContain('PPL delta: n/a');
    expect(line).not.toMatch(/KL: 0/);
    expect(formatParity({ ...report, klMean: 0, pplDeltaPct: 0 })).toContain('KL: 0.000000');
  });

  it('the frozen contract rejects unknown fields and nulls for missing logprobs', () => {
    const report = {
      mode: 'tolerance',
      referenceRecordId: 'self',
      agreementTokens: 3,
      top1AgreementPct: 50,
      aaBoundPct: 0,
      pass: false,
    };
    expect(parityReportSchema.safeParse(report).success).toBe(true);
    expect(parityReportSchema.safeParse({ ...report, klMean: null }).success).toBe(false);
    expect(parityReportSchema.safeParse({ ...report, extra: 1 }).success).toBe(false);
    expect(parityReportSchema.safeParse({ ...report, mode: 'exact' }).success).toBe(false);
  });
});
