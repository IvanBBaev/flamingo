import type { ParityReport } from '@memfit/contracts';

/**
 * One line for a parity report. Without logprobs KL and PPL delta print as `n/a`, never as 0.
 * Example: `parity bit-exact pass | agreement 64 tok | top-1 100.0 % | KL: n/a |
 * PPL delta: n/a | A/A 0.0 % | reference self`.
 */
export function formatParity(report: ParityReport): string {
  const kl = report.klMean === undefined ? 'n/a' : report.klMean.toFixed(6);
  const ppl =
    report.pplDeltaPct === undefined
      ? 'n/a'
      : `${report.pplDeltaPct >= 0 ? '+' : ''}${report.pplDeltaPct.toFixed(2)} %`;
  return [
    `parity ${report.mode} ${report.pass ? 'pass' : 'FAIL'}`,
    `agreement ${report.agreementTokens} tok`,
    `top-1 ${report.top1AgreementPct.toFixed(1)} %`,
    `KL: ${kl}`,
    `PPL delta: ${ppl}`,
    `A/A ${report.aaBoundPct.toFixed(1)} %`,
    `reference ${report.referenceRecordId.slice(0, 12)}`,
  ].join(' | ');
}
